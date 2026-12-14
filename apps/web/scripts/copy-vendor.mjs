#!/usr/bin/env node
// Copies self-hosted engine assets (pdf.js data, Tesseract, ONNX Runtime) from node_modules into
// static/vendor so the app never fetches code from a CDN. Runs before dev/build. Each package ends up in a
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
import { licenseOf, VENDORED_FILE } from '../licenses.config.js';
import { patchGlue, esmGlue, officeNotice } from './office-glue.mjs';
import { check as checkOfficePack } from './office-pack.mjs';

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
		let dir = dirname(req.resolve(name));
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

// eSpeak NG (GPL-3.0-or-later, packaged by phonemizer.js, Apache-2.0) for text to speech, as a program of
// its own: phonemizer.js runs only in vendor/phonemizer/worker.js (scripts/phonemizer-worker.mjs), which
// loads nothing else and exchanges plain data with the app by messages. Neither is part of the app's
// bundles. Both licence texts and the pinned sources (NOTICE.txt) ship alongside.
const phonemizer = pkgDir('phonemizer');
const PHONEMIZER = {
	version: '1.2.1',
	commit: '6835144b7ee9043129222549c1ed2f6a27216278',
	integrity:
		'sha512-v0KJ4mi2T4Q7eJQ0W15Xd4G9k4kICSXE8bpDeJ8jisL4RyJhNWsweKTOi88QXFc4r4LZlz5jVL5lCHhkpdT71A=='
};
const installed = JSON.parse(readFileSync(join(phonemizer, 'package.json'), 'utf8')).version;
if (installed !== PHONEMIZER.version)
	throw new Error(
		`phonemizer ${installed} is installed, but its sources are declared for ${PHONEMIZER.version}: update PHONEMIZER and NOTICE.txt in copy-vendor.mjs`
	);
mkdirSync(join(vendor, 'phonemizer'), { recursive: true });
cpSync(join(phonemizer, 'dist/phonemizer.js'), join(vendor, 'phonemizer/phonemizer.js'));
cpSync(join(here, 'phonemizer-worker.mjs'), join(vendor, 'phonemizer/worker.js'));
cpSync(join(phonemizer, 'LICENSE'), join(vendor, 'phonemizer/LICENSE-phonemizer.js.txt'));
cpSync(join(here, 'licenses/GPL-3.0.txt'), join(vendor, 'phonemizer/LICENSE-eSpeak-NG.txt'));
writeFileSync(
	join(vendor, 'phonemizer/NOTICE.txt'),
	`Text to speech: pronunciation by eSpeak NG, packaged by phonemizer.js

phonemizer.js ${PHONEMIZER.version}: Apache-2.0 (LICENSE-phonemizer.js.txt)
  Source:  https://github.com/xenova/phonemizer.js/tree/${PHONEMIZER.commit}
  Package: https://registry.npmjs.org/phonemizer/-/phonemizer-${PHONEMIZER.version}.tgz
           (${PHONEMIZER.integrity})
  phonemizer.js here is that package's dist/phonemizer.js, unmodified.

eSpeak NG: GPL-3.0-or-later (LICENSE-eSpeak-NG.txt)
  Inside phonemizer.js: eSpeak NG compiled to JavaScript with eSpeak NG's own emscripten port, with its
  English data only (src/espeakng.worker.js in the phonemizer.js source above). Tiffin applies no patches.
  phonemizer.js does not state which eSpeak NG revision it was built from; eSpeak NG's source, including
  the emscripten port: https://github.com/espeak-ng/espeak-ng (emscripten/ in that repository).

worker.js: Tiffin (AGPL-3.0-only). It runs eSpeak NG as a separate program in its own worker, loading only
phonemizer.js and exchanging plain data (text in, phonemes out) with the app through messages.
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
mkdirSync(dirname(VENDORED_FILE), { recursive: true });
writeFileSync(VENDORED_FILE, JSON.stringify([...vendored.values()], null, '\t'));
