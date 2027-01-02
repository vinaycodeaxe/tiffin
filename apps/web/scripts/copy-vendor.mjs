#!/usr/bin/env node
// Copies self-hosted engine assets (pdf.js data, Tesseract, ONNX Runtime) from node_modules into
// static/vendor so the app loads code from its own origin. Runs before dev/build. Each package ends up in a
// folder named after its content, static/vendor/<package>-<hash>/ (vendor.config.js).
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { icons as lucide } from 'lucide';
import { licenseOf, VENDORED_FILE } from '../licenses.config.js';
import { icons } from '../src/lib/ui/icons.ts';
import { patchGlue, esmGlue, officeNotice } from './office-glue.mjs';
import { check as checkOfficePack } from './office-pack.mjs';
import { vtracerModule } from './vtracer-glue.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, '../static/vendor');
const toolsDir = join(here, '../../../packages/tools');
const requireFromTools = createRequire(join(toolsDir, 'package.json'));
const requireFromWeb = createRequire(join(here, '../package.json'));

const findPkgDir = (name, req) => {
	// Resolve package.json directly when exported, else walk up from the main entry.
	try {
		return dirname(req.resolve(`${name}/package.json`));
	} catch {
		// Packages that only offer ES modules can't be resolved from here, so look where Node would.
		const plain = req.resolve.paths(name).map((p) => join(p, name));
		let dir = plain.find((d) => existsSync(join(d, 'package.json'))) ?? dirname(req.resolve(name));
		const isRoot = (d) =>
			existsSync(join(d, 'package.json')) &&
			JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).name === name;
		while (!isRoot(dir) && dirname(dir) !== dir) dir = dirname(dir);
		return dir;
	}
};
// Every package files are vendored from, for scripts/check-licenses.mjs.
const vendored = new Map();
const pkgDir = (name, req = requireFromTools) => {
	const dir = findPkgDir(name, req);
	const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	vendored.set(`${pkg.name}@${pkg.version}`, {
		name: pkg.name,
		version: pkg.version,
		license: licenseOf(pkg),
		dir
	});
	return dir;
};

rmSync(vendor, { recursive: true, force: true });
mkdirSync(vendor, { recursive: true });

// Generate a Vite asset (not an optional engine pack) so every route shares one immutable SVG.
pkgDir('lucide', requireFromWeb);
const symbols = [...icons].map((name) => {
	const key = name.replace(/(^|-)([a-z0-9])/g, (_, prefix, letter) => letter.toUpperCase());
	const nodes = lucide[key];
	if (!nodes) throw new Error(`Unknown Lucide icon: ${name}`);
	const shapes = nodes.map(([tag, fields]) => {
		if (!/^(path|rect|ellipse|circle|line|polyline)$/.test(tag))
			throw new Error(`Unexpected shape in ${name}: ${tag}`);
		const attributes = Object.entries(fields).map(([attr, value]) => {
			if (
				!/^(d|x|y|width|height|rx|cx|cy|ry|r|fill|x1|x2|y1|y2|points)$/.test(attr) ||
				/[<>"&]/.test(value)
			)
				throw new Error(`Unexpected attribute in ${name}: ${attr}`);
			return `${attr}="${value}"`;
		});
		return `<${tag} ${attributes.join(' ')}/>`;
	});
	return `<symbol id="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${shapes.join('')}</symbol>`;
});
mkdirSync(dirname(VENDORED_FILE), { recursive: true });
writeFileSync(
	join(dirname(VENDORED_FILE), 'ui.svg'),
	`<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`
);

// pdf.js: CMaps, standard fonts, wasm decoders, ICC profiles.
const pdfjs = pkgDir('pdfjs-dist');
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
	cpSync(join(pdfjs, d), join(vendor, 'pdfjs', d), { recursive: true });
}

// Tesseract.js worker + LSTM cores + English model.
const tess = pkgDir('tesseract.js');
const core = pkgDir('tesseract.js-core', createRequire(join(tess, 'package.json')));
mkdirSync(join(vendor, 'tesseract/lang'), { recursive: true });
cpSync(join(tess, 'dist/worker.min.js'), join(vendor, 'tesseract/worker.min.js'));
for (const f of readdirSync(core)) {
	if (/^tesseract-core.*lstm\.wasm\.js$/.test(f))
		cpSync(join(core, f), join(vendor, 'tesseract', f));
}
const eng = pkgDir('@tesseract.js-data/eng', requireFromWeb);
// Still gzipped (tesseract.js unpacks it by its magic bytes), but named without .gz: Azure Static Web
// Apps serves *.gz with Content-Encoding: gzip, so browsers would unpack it on the way in and the offline
// pack's SHA-256 check would fail. See getOcrWorker() in packages/tools/src/lib/ocr.ts.
cpSync(
	join(eng, '4.0.0_best_int/eng.traineddata.gz'),
	join(vendor, 'tesseract/lang/eng.traineddata')
);

// ONNX Runtime Web (WASM, single + multi-threaded via the same binary).
const ort = pkgDir('onnxruntime-web');
mkdirSync(join(vendor, 'ort'), { recursive: true });
for (const f of readdirSync(join(ort, 'dist'))) {
	if (/^ort-wasm-simd-threaded\.(mjs|wasm)$/.test(f))
		cpSync(join(ort, 'dist', f), join(vendor, 'ort', f));
}

// ZXing WASM: the reader (QR/barcode scanning, via barcode-detector) and the writer (barcode generator).
const zxing = pkgDir('zxing-wasm', createRequire(join(pkgDir('barcode-detector'), 'package.json')));
mkdirSync(join(vendor, 'zxing'), { recursive: true });
cpSync(join(zxing, 'dist/reader/zxing_reader.wasm'), join(vendor, 'zxing/zxing_reader.wasm'));
cpSync(
	join(pkgDir('zxing-wasm'), 'dist/writer/zxing_writer.wasm'),
	join(vendor, 'zxing/zxing_writer.wasm')
);

// RNNoise (BSD-3-Clause, release 0.1 built to WebAssembly by Jitsi's Apache-2.0 package) for removing background
// noise: 112 KB with its model, fetched by the noise-removal tool on first use. Both licence texts ship alongside.
const rnnoise = pkgDir('@jitsi/rnnoise-wasm');
mkdirSync(join(vendor, 'rnnoise'), { recursive: true });
cpSync(join(rnnoise, 'dist/rnnoise.wasm'), join(vendor, 'rnnoise/rnnoise.wasm'));
cpSync(join(rnnoise, 'LICENSE'), join(vendor, 'rnnoise/LICENSE-rnnoise-wasm.txt'));
cpSync(
	join(here, 'licenses/RNNoise-BSD-3-Clause.txt'),
	join(vendor, 'rnnoise/LICENSE-RNNoise.txt')
);

// VTracer (MIT or Apache-2.0) for Image to SVG: 0.7 MB, fetched when a picture is first traced. The package has
// no licence file, so its own and those of the crates compiled into it come from licenses/notices/.
const vtracer = pkgDir('@visioncortex/vtracer');
mkdirSync(join(vendor, 'vtracer'), { recursive: true });
writeFileSync(
	join(vendor, 'vtracer/vtracer.mjs'),
	vtracerModule(readFileSync(join(vtracer, 'pkg/vtracer_wasm.js'), 'utf8'))
);
cpSync(join(vtracer, 'pkg/vtracer_wasm_bg.wasm'), join(vendor, 'vtracer/vtracer.wasm'));
const vtNotices = join(here, '../licenses/notices/@visioncortex/vtracer');
writeFileSync(
	join(vendor, 'vtracer/LICENSE.txt'),
	['VTracer-LICENSE.txt', 'Rust-crates-LICENSES.txt']
		.map((f) => readFileSync(join(vtNotices, f), 'utf8').trim())
		.join('\n\n\n') + '\n'
);

// eSpeak NG (GPL-3.0-or-later) for text to speech, as a program of its own: built from release 1.52.0 by
// tools/espeak/build-espeak.sh (committed output: tools/espeak/dist), it runs only in
// vendor/phonemizer/worker.js (scripts/phonemizer-worker.mjs), which loads nothing else and exchanges plain
// data with the app by messages. Neither is part of the app's bundles. The GPL text and the sources
// (NOTICE.txt) ship alongside.
const espeakDist = join(here, '../../../tools/espeak/dist');
const espeakBuild = readFileSync(join(espeakDist, 'BUILD.txt'), 'utf8');
const espeak = readFileSync(join(espeakDist, 'espeak-ng.mjs'));
const pinned = /SHA-256: ([0-9a-f]{64})/.exec(espeakBuild)?.[1];
if (createHash('sha256').update(espeak).digest('hex') !== pinned)
	throw new Error(
		'tools/espeak/dist/espeak-ng.mjs does not match its BUILD.txt: rebuild it with tools/espeak/build-espeak.sh'
	);
// Built here rather than taken from a package, so recorded as one for check-licenses (copyleft.json declares
// "espeak-ng@<version>").
const [, espeakVersion, espeakLicense] =
	/^eSpeak NG (\d+\.\d+\.\d+) \([0-9a-f]{40}\), (\S+)$/m.exec(espeakBuild) ?? [];
if (!espeakVersion || !espeakLicense)
	throw new Error('tools/espeak/dist/BUILD.txt does not name the eSpeak NG release and licence');
vendored.set(`espeak-ng@${espeakVersion}`, {
	name: 'espeak-ng',
	version: espeakVersion,
	license: espeakLicense,
	homepage: 'https://github.com/espeak-ng/espeak-ng'
});
// The Secret scanner's key formats are data made from Betterleaks' rules (tools/secret-rules/build.mjs).
const keyFormats = join(here, '../../../packages/tools/src/security/leaks/rules.json');
const [, rulesVersion] = /Betterleaks (\d+\.\d+\.\d+)/.exec(readFileSync(keyFormats, 'utf8')) ?? [];
if (!rulesVersion) throw new Error('rules.json does not name the release of Betterleaks');
vendored.set(`betterleaks@${rulesVersion}`, {
	name: 'betterleaks',
	version: rulesVersion,
	license: 'MIT',
	homepage: 'https://github.com/betterleaks/betterleaks'
});
mkdirSync(join(vendor, 'phonemizer'), { recursive: true });
writeFileSync(join(vendor, 'phonemizer/espeak-ng.mjs'), espeak);
cpSync(join(here, 'phonemizer-worker.mjs'), join(vendor, 'phonemizer/worker.js'));
cpSync(join(here, 'licenses/GPL-3.0.txt'), join(vendor, 'phonemizer/LICENSE-eSpeak-NG.txt'));
writeFileSync(
	join(vendor, 'phonemizer/NOTICE.txt'),
	`Text to speech: pronunciation by eSpeak NG

espeak-ng.mjs: eSpeak NG, GPL-3.0-or-later (LICENSE-eSpeak-NG.txt), compiled to WebAssembly.
${espeakBuild.trim()}

Corresponding source:
  eSpeak NG ${espeakVersion}: https://github.com/espeak-ng/espeak-ng/tree/${espeakVersion}
                    (https://github.com/espeak-ng/espeak-ng/archive/refs/tags/${espeakVersion}.tar.gz)
  Build script:     ../../licenses/build/build-espeak.sh on this site (tools/espeak/build-espeak.sh in
                    Tiffin's source; it pins the Emscripten, CMake and Python versions)
  Patch:            ../../licenses/patches/espeak-ng.patch on this site (tools/espeak/espeak-ng.patch:
                    IPA with multi-letter phonemes tied by ^; no worker wrapper)

worker.js: Tiffin (AGPL-3.0-only). It runs eSpeak NG as a separate program in its own worker, loading only
espeak-ng.mjs and exchanging plain data (text in, phonemes out) with the app through messages.
`
);

// HarfBuzz text shaping for the PDFs Tiffin makes (packages/tools/src/lib/shaped-text.ts), unmodified.
// harfbuzzjs (the JavaScript binding: MIT) only carries its own licence; the notices of the HarfBuzz compiled
// into harfbuzz.wasm ("Old MIT", and MIT for Microsoft's USE data) are in licenses/notices/harfbuzzjs/ and
// ship alongside too.
const harfbuzz = pkgDir('harfbuzzjs');
const HARFBUZZ = { harfbuzzjs: '1.6.4', harfbuzz: '15.0.0' };
const hbInstalled = JSON.parse(readFileSync(join(harfbuzz, 'package.json'), 'utf8')).version;
if (hbInstalled !== HARFBUZZ.harfbuzzjs)
	throw new Error(
		`harfbuzzjs ${hbInstalled} is installed, but HarfBuzz's notices are for harfbuzzjs ${HARFBUZZ.harfbuzzjs} (HarfBuzz ${HARFBUZZ.harfbuzz}): check the HarfBuzz version it embeds (versionString()), update licenses/notices/harfbuzzjs/ and HARFBUZZ in copy-vendor.mjs`
	);
mkdirSync(join(vendor, 'harfbuzz'), { recursive: true });
for (const f of ['index.mjs', 'harfbuzz.js', 'harfbuzz.wasm'])
	cpSync(join(harfbuzz, 'dist', f), join(vendor, 'harfbuzz', f));
const hbNotices = join(here, '../licenses/notices/harfbuzzjs');
writeFileSync(
	join(vendor, 'harfbuzz/LICENSE.txt'),
	[
		`harfbuzzjs ${HARFBUZZ.harfbuzzjs}, MIT (index.mjs, harfbuzz.js and the binding in harfbuzz.wasm)`,
		`Source: https://github.com/harfbuzz/harfbuzzjs/tree/v${HARFBUZZ.harfbuzzjs}`,
		'',
		readFileSync(join(harfbuzz, 'LICENSE'), 'utf8').trim(),
		...readdirSync(hbNotices)
			.sort()
			.flatMap((f) => ['', '', readFileSync(join(hbNotices, f), 'utf8').trim()]),
		''
	].join('\n')
);

// Harper, the Grammar checker's engine: its smaller build, which leaves out the Typst parser and thesaurus. The
// npm package doesn't name the Rust crates compiled in; licenses/notices/harper.js/ does, for this version.
const harper = pkgDir('harper.js');
const HARPER = '3.2.0';
const harperInstalled = JSON.parse(readFileSync(join(harper, 'package.json'), 'utf8')).version;
if (harperInstalled !== HARPER)
	throw new Error(
		`harper.js ${harperInstalled} is installed, but the notices of its Rust crates are for ${HARPER}: run tools/harper/notices.mjs, update src/lib/copyleft.json and HARPER in copy-vendor.mjs`
	);
mkdirSync(join(vendor, 'harper'), { recursive: true });
cpSync(
	join(harper, 'dist/harper_wasm_slim_bg.wasm'),
	join(vendor, 'harper/harper_wasm_slim_bg.wasm')
);

// YARA-X (BSD-3-Clause) for the YARA rule tester: 6 MB, 2 MB of them to download, fetched when rules are first checked. The
// package has no licence file and doesn't name the Rust crates compiled in; licenses/notices/@virustotal/yara-x/ has both.
const yara = pkgDir('@virustotal/yara-x');
const YARA = '1.25.0';
const yaraInstalled = JSON.parse(readFileSync(join(yara, 'package.json'), 'utf8')).version;
if (yaraInstalled !== YARA)
	throw new Error(
		`@virustotal/yara-x ${yaraInstalled} is installed, but the notices of its Rust crates are for ${YARA}: run tools/yara-x/notices.mjs, check the two other files beside them, and update YARA in copy-vendor.mjs`
	);
mkdirSync(join(vendor, 'yara-x'), { recursive: true });
cpSync(join(yara, 'pkg/yara_x_js.js'), join(vendor, 'yara-x/yara-x.mjs'));
cpSync(join(yara, 'pkg/yara_x_js_bg.wasm'), join(vendor, 'yara-x/yara-x.wasm'));
const yaraNotices = join(here, '../licenses/notices/@virustotal/yara-x');
writeFileSync(
	join(vendor, 'yara-x/LICENSE.txt'),
	['YARA-X-LICENSE.txt', 'rust-std-LICENSE.txt', 'rust-crates.txt']
		.map((f) => readFileSync(join(yaraNotices, f), 'utf8').trim())
		.join('\n\n\n') + '\n'
);

// LibreOffice's WebAssembly glue for the Office engine, without run-time code generation (office-glue.mjs).
// The engine itself (soffice.wasm + soffice.data, 236 MiB) is downloaded from PACKS_URL (office-pack.mjs).
const office = pkgDir('@matbee/libreoffice-converter', requireFromWeb);
// The glue only works with the binaries it was built with: the pinned chunks must be those binaries.
checkOfficePack();
const glue = patchGlue(readFileSync(join(office, 'wasm/soffice.js'), 'utf8'));
mkdirSync(join(vendor, 'libreoffice'), { recursive: true });
writeFileSync(join(vendor, 'libreoffice/soffice.js'), glue);
writeFileSync(join(vendor, 'libreoffice/soffice.mjs'), esmGlue(glue));
writeFileSync(join(vendor, 'libreoffice/NOTICE.txt'), officeNotice());

// Fonts for PDFs (SIL Open Font License): Noto Sans for India's scripts, and metric-compatible stand-ins for
// Arial, Times New Roman, Courier New, Calibri and Cambria. Paths match packages/tools/src/lib/fonts.ts.
const FONTS = [
	...[
		['noto-sans-devanagari', 'NotoSansDevanagari'],
		['noto-sans-bengali', 'NotoSansBengali'],
		['noto-sans-gurmukhi', 'NotoSansGurmukhi'],
		['noto-sans-gujarati', 'NotoSansGujarati'],
		['noto-sans-oriya', 'NotoSansOriya'],
		['noto-sans-tamil', 'NotoSansTamil'],
		['noto-sans-telugu', 'NotoSansTelugu'],
		['noto-sans-kannada', 'NotoSansKannada'],
		['noto-sans-malayalam', 'NotoSansMalayalam']
	].map(([pkg, name]) => ({ pkg, name, styles: { Regular: '400Regular', Bold: '700Bold' } })),
	...[
		['arimo', 'Arimo'],
		['tinos', 'Tinos'],
		['cousine', 'Cousine'],
		['carlito', 'Carlito'],
		['caladea', 'Caladea']
	].map(([pkg, name]) => ({
		pkg,
		name,
		styles: {
			Regular: '400Regular',
			Bold: '700Bold',
			Italic: '400Regular_Italic',
			BoldItalic: '700Bold_Italic'
		}
	}))
];
mkdirSync(join(vendor, 'fonts'), { recursive: true });
for (const { pkg, name, styles } of FONTS) {
	const dir = pkgDir(`@expo-google-fonts/${pkg}`, requireFromWeb);
	const family = readdirSync(join(dir, '400Regular'))
		.find((f) => f.endsWith('.ttf'))
		.replace(/_400Regular\.ttf$/, '');
	for (const [style, folder] of Object.entries(styles))
		cpSync(
			join(dir, folder, `${family}_${folder}.ttf`),
			join(vendor, 'fonts', `${name}-${style}.ttf`)
		);
	cpSync(join(dir, 'LICENSE_FONT'), join(vendor, 'fonts', `${name}-OFL.txt`));
}

const walk = (dir, files = []) => {
	for (const f of readdirSync(dir)) {
		const p = join(dir, f);
		if (statSync(p).isDirectory()) walk(p, files);
		else files.push(p);
	}
	return files;
};

// Static hosts refuse or mis-type files without an extension (Azure Static Web Apps serves none), so
// licence texts such as pdfjs/cmaps/LICENSE ship as LICENSE.txt.
for (const p of walk(vendor)) if (!extname(p)) renameSync(p, `${p}.txt`);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const relative = (p) =>
	p
		.slice(vendor.length + 1)
		.split('\\')
		.join('/');

// Each package's folder is named after its content, static/vendor/<package>-<hash>/ (vendor.config.js), so
// hosts let browsers keep these files for good. The paths inside a folder stay as they are.
const hashes = new Map(walk(vendor).map((p) => [relative(p), sha256(readFileSync(p))]));
for (const dir of readdirSync(vendor)) {
	if (!statSync(join(vendor, dir)).isDirectory()) continue;
	const listing = [...hashes]
		.filter(([path]) => path.startsWith(`${dir}/`))
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([path, hash]) => `${path.slice(dir.length + 1)} ${hash}\n`)
		.join('');
	renameSync(join(vendor, dir), join(vendor, `${dir}-${sha256(listing).slice(0, 8)}`));
}

// Every file with its size and SHA-256, which offline packs are checked against: manifest-<hash>.json.
const files = walk(vendor);
const manifest = files.map((p) => ({
	path: `/vendor/${relative(p)}`,
	bytes: statSync(p).size,
	sha256: sha256(readFileSync(p))
}));
const manifestJson = JSON.stringify(manifest);
writeFileSync(join(vendor, `manifest-${sha256(manifestJson).slice(0, 8)}.json`), manifestJson);
const total = manifest.reduce((n, f) => n + f.bytes, 0);
console.log(`vendor: ${manifest.length} files, ${(total / 1048576).toFixed(1)} MB → static/vendor`);
writeFileSync(VENDORED_FILE, JSON.stringify([...vendored.values()], null, '\t'));
