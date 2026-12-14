import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchGlue } from '../../../apps/web/scripts/office-glue.mjs';
import { ENGINE_ENV, type Soffice } from '../src/office/lok';

/**
 * LibreOffice's WebAssembly build running in Node, for integration tests: the same runtime files the app
 * downloads (from @matbee/libreoffice-converter, pinned like apps/web), the same hooks as the browser worker,
 * and the same glue the app ships — with embind's code generation replaced (apps/web/scripts/office-glue.mjs),
 * so these tests also show that the replacement behaves like the original.
 */
export function runtimeDir(): string {
	const require = createRequire(import.meta.url);
	return require.resolve('@matbee/libreoffice-converter/package.json').replace(/package\.json$/, 'wasm/');
}

let loading: Promise<{ M: Soffice; memory: WebAssembly.Memory }> | null = null;

/** One engine per test process: Emscripten's glue keeps its state in a global Module. */
export function loadSoffice(): Promise<{ M: Soffice; memory: WebAssembly.Memory }> {
	loading ??= new Promise((resolve, reject) => {
		const dir = runtimeDir();
		const wasm = readFileSync(`${dir}soffice.wasm`);
		const data = readFileSync(`${dir}soffice.data`);
		let memory: WebAssembly.Memory;
		const module = {
			// As in the browser worker: LibreOfficeKit sets LibreOffice up, without soffice's main().
			noInitialRun: true,
			preRun: [(m: { ENV: Record<string, string> }) => Object.assign(m.ENV, ENGINE_ENV)],
			print() {},
			printErr() {},
			getPreloadedPackage: () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
			instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
				memory = imports.env!.memory as WebAssembly.Memory;
				WebAssembly.instantiate(wasm, imports).then((r) => receive(r.instance, r.module), reject);
				return {};
			},
			onRuntimeInitialized: () => resolve({ M: module as unknown as Soffice, memory }),
			onAbort: (what: unknown) => reject(new Error(`LibreOffice aborted: ${String(what)}`))
		};
		(globalThis as { Module?: unknown }).Module = module;
		// soffice.js and soffice.cjs are the same file; Node loads CommonJS from a .cjs name.
		const glue = patchGlue(readFileSync(`${dir}soffice.js`, 'utf8'));
		const file = join(tmpdir(), `tiffin-soffice-${createHash('sha256').update(glue).digest('hex').slice(0, 16)}.cjs`);
		writeFileSync(file, glue);
		createRequire(import.meta.url)(file);
	});
	return loading;
}
