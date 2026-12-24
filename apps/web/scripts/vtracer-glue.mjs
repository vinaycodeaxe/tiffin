// VTracer's npm package targets Node: its wasm-bindgen glue is CommonJS and reads the .wasm with fs as it
// loads. copy-vendor.mjs ships the same glue as an ES module for the tool worker, started with bytes the
// caller fetched.

const LOADER = `const wasmPath = \`\${__dirname}/vtracer_wasm_bg.wasm\`;
const wasmBytes = require('fs').readFileSync(wasmPath);
const wasmModule = new WebAssembly.Module(wasmBytes);
let wasmInstance = new WebAssembly.Instance(wasmModule, __wbg_get_imports());
let wasm = wasmInstance.exports;
wasm.__wbindgen_start();`;

const START = `let wasm;
/** Start (or, after a crash, restart) the engine from the bytes of vtracer.wasm. */
export default async function start(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, __wbg_get_imports());
    wasm = instance.exports;
    cachedDataViewMemory0 = cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
}`;

/** The package's pkg/vtracer_wasm.js as an ES module. Throws if it isn't the glue this expects. */
export function vtracerModule(text) {
	if (text.split(LOADER).length !== 2)
		throw new Error('VTracer glue: its loader changed: update scripts/vtracer-glue.mjs');
	const out = text
		.replace(LOADER, () => START)
		.replace(/^exports\.(\w+) = \1;$/gm, (_, name) => `export { ${name} };`);
	const left = /\brequire\(|\bexports\.|__dirname|\bnew Function\b|\beval\(/.exec(out);
	if (left)
		throw new Error(`VTracer glue: still has "${left[0]}": update scripts/vtracer-glue.mjs`);
	if (!out.includes('export { vectorize_rgba };'))
		throw new Error('VTracer glue: no vectorize_rgba export: update scripts/vtracer-glue.mjs');
	return `// VTracer (MIT; see LICENSE.txt), its npm package's glue as an ES module.\n${out}`;
}
