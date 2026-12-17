/// <reference lib="webworker" />
// Runs untrusted regular expressions off the main thread. The page terminates this worker
// if it doesn't answer in time, so catastrophic backtracking can never freeze the UI.

import { evaluateRegex, type RegexOptions } from '@tiffin/tools/lib/regex';

export interface RegexRequest extends RegexOptions {
	id: number;
}

export type RegexResponse =
	| ({ id: number; ok: true; ms: number } & ReturnType<typeof evaluateRegex>)
	| { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<RegexRequest>) => {
	const { id } = e.data;
	const t0 = performance.now();
	try {
		const result = evaluateRegex(e.data);
		const res: RegexResponse = {
			id,
			ok: true,
			...result,
			ms: performance.now() - t0
		};
		postMessage(res);
	} catch (err) {
		const res: RegexResponse = { id, ok: false, error: (err as Error).message };
		postMessage(res);
	}
};

// Loaded: the page starts its time limit only now, so a slow first load never counts as a runaway pattern.
postMessage({ ready: true });
