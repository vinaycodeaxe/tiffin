/// <reference lib="webworker" />
// Runs untrusted regular expressions off the main thread. The page terminates this worker
// if it doesn't answer in time, so catastrophic backtracking can never freeze the UI.

export interface RegexRequest {
	id: number;
	pattern: string;
	flags: string;
	text: string;
	replacement: string | null;
	limit: number;
}

export interface RegexMatch {
	index: number;
	end: number;
	value: string;
	groups: (string | undefined)[];
	named: Record<string, string | undefined> | null;
}

export type RegexResponse =
	| {
			id: number;
			ok: true;
			matches: RegexMatch[];
			truncated: boolean;
			replaced: string | null;
			ms: number;
	  }
	| { id: number; ok: false; error: string };

function advance(text: string, i: number, unicode: boolean): number {
	if (unicode && i < text.length - 1) {
		const c = text.charCodeAt(i);
		if (c >= 0xd800 && c <= 0xdbff) return i + 2;
	}
	return i + 1;
}

self.onmessage = (e: MessageEvent<RegexRequest>) => {
	const { id, pattern, flags, text, replacement, limit } = e.data;
	const t0 = performance.now();
	try {
		const re = new RegExp(pattern, flags);
		const matches: RegexMatch[] = [];
		let truncated = false;
		const push = (m: RegExpExecArray) =>
			matches.push({
				index: m.index,
				end: m.index + m[0].length,
				value: m[0],
				groups: m.slice(1),
				named: m.groups ? { ...m.groups } : null
			});

		if (re.global || re.sticky) {
			re.lastIndex = 0;
			let m: RegExpExecArray | null;
			while ((m = re.exec(text))) {
				if (matches.length >= limit) {
					truncated = true;
					break;
				}
				push(m);
				if (m[0] === '') re.lastIndex = advance(text, re.lastIndex, re.unicode || re.unicodeSets);
				if (!re.global) break;
			}
		} else {
			const m = re.exec(text);
			if (m) push(m);
		}

		let replaced: string | null = null;
		if (replacement !== null) {
			re.lastIndex = 0;
			replaced = text.replace(re, replacement);
		}
		const res: RegexResponse = {
			id,
			ok: true,
			matches,
			truncated,
			replaced,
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
