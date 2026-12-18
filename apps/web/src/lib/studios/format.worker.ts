/// <reference lib="webworker" />
import { messageDetail, type UiMessage } from '@tiffin/core';
// Formats and minifies code off the main thread; Prettier plugins, terser and csso load on demand.
import {
	checkXml,
	formatCode,
	loadEngines,
	minifyCode,
	type FormatOptions,
	type Lang
} from '@tiffin/tools/lib/format';

export interface FormatRequest {
	id: number;
	action: 'format' | 'minify' | 'check-xml';
	lang: Lang;
	code: string;
	options: FormatOptions;
}

/** 'started' arrives once the engines are loaded, so the caller times only the work itself. */
export type FormatResponse =
	| { id: number; started: true }
	| { id: number; ok: true; code: string; ms: number }
	| { id: number; ok: false; error: UiMessage; line?: number; column?: number };

const post = (m: FormatResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (e: MessageEvent<FormatRequest>) => {
	const { id, action, lang, code, options } = e.data;
	try {
		if (action !== 'check-xml') await loadEngines(action, lang);
		post({ id, started: true });
		const started = performance.now();
		let out = '';
		if (action === 'check-xml') checkXml(code);
		else
			out =
				action === 'format' ? await formatCode(lang, code, options) : await minifyCode(lang, code);
		post({ id, ok: true, code: out, ms: performance.now() - started });
	} catch (err) {
		const e2 = err as Error & { line?: number; column?: number };
		post({ id, ok: false, error: messageDetail(err), line: e2?.line, column: e2?.column });
	}
};
