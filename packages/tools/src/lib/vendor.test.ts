import { describe, expect, it } from 'vitest';
import { vendorPath } from './vendor';

describe('vendored files, named by package', () => {
	const dirs = { tesseract: 'tesseract-1a2b3c4d', ort: 'ort-00ff00ff' };

	it("get their folder's content hash, and keep the rest of the path", () => {
		expect(vendorPath('/vendor/tesseract/worker.min.js', dirs)).toBe(
			'/vendor/tesseract-1a2b3c4d/worker.min.js'
		);
		expect(vendorPath('/vendor/ort/', dirs)).toBe('/vendor/ort-00ff00ff/');
		expect(vendorPath('/vendor/ort', dirs)).toBe('/vendor/ort-00ff00ff');
		expect(vendorPath('vendor/ort/ort-wasm-simd-threaded.mjs', dirs)).toBe(
			'vendor/ort-00ff00ff/ort-wasm-simd-threaded.mjs'
		);
	});

	it('leave every other path alone', () => {
		for (const path of [
			'/models/u2netp.onnx',
			'/vendor/tesseract-1a2b3c4d/worker.min.js',
			'/vendor/unknown/x.js',
			'/vendor/constructor/x.js',
			'/tools/vendor/tesseract/x.js'
		])
			expect(vendorPath(path, dirs), path).toBe(path);
	});
});
