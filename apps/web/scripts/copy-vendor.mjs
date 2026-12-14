#!/usr/bin/env node
// Copies self-hosted engine assets (pdf.js data, Tesseract, ONNX Runtime) from node_modules into
// static/vendor so the app never fetches code from a CDN. Runs before dev/build.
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

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, '../static/vendor');
const toolsDir = join(here, '../../../packages/tools');
const requireFromTools = createRequire(join(toolsDir, 'package.json'));
const requireFromWeb = createRequire(join(here, '../package.json'));

const pkgDir = (name, req = requireFromTools) => {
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

// eSpeak NG (via phonemizer.js) for text to speech: one self-contained ES module (English data, WASM
// inlined), loaded with import() only when the speech tool runs — never part of the app's own chunks.
// Apache-2.0 wrapper around GPL-3.0-or-later eSpeak NG; both licence texts ship alongside.
const phonemizer = pkgDir('phonemizer');
mkdirSync(join(vendor, 'phonemizer'), { recursive: true });
cpSync(join(phonemizer, 'dist/phonemizer.js'), join(vendor, 'phonemizer/phonemizer.js'));
cpSync(join(phonemizer, 'LICENSE'), join(vendor, 'phonemizer/LICENSE.txt'));
writeFileSync(
	join(vendor, 'phonemizer/NOTICE.txt'),
	'phonemizer.js (https://github.com/xenova/phonemizer.js), Apache-2.0, bundles eSpeak NG\n' +
		'(https://github.com/espeak-ng/espeak-ng), GPL-3.0-or-later. Source: the eSpeak NG repository.\n'
);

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

// Asset manifest with hashes, used by the service worker to verify "offline packs".
const files = walk(vendor);
const manifest = files.map((p) => ({
	path:
		'/vendor/' +
		p
			.slice(vendor.length + 1)
			.split('\\')
			.join('/'),
	bytes: statSync(p).size,
	sha256: createHash('sha256').update(readFileSync(p)).digest('hex')
}));
writeFileSync(join(vendor, 'manifest.json'), JSON.stringify(manifest));
const total = manifest.reduce((n, f) => n + f.bytes, 0);
console.log(`vendor: ${manifest.length} files, ${(total / 1048576).toFixed(1)} MB → static/vendor`);
