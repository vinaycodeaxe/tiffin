/// <reference lib="webworker" />
// Computes text-tool previews off the main thread. The page terminates this worker when a request
// takes too long (e.g. a catastrophic regular expression), so typing can never freeze the UI.
import {
	cleanText,
	convertCase,
	textStats,
	type CaseMode,
	type CleanOptions,
	type CleanResult,
	type TextStats
} from '@tiffin/tools/lib/text';

export type PreviewRequest =
	| {
			id: number;
			kind: 'count';
			text: string;
			readingWpm: number;
			speakingWpm: number;
			keywords: number;
	  }
	| { id: number; kind: 'case'; text: string; mode: CaseMode }
	| { id: number; kind: 'clean'; text: string; options: CleanOptions };

export type PreviewResponse =
	| { id: number; ok: true; kind: 'count'; stats: TextStats }
	| { id: number; ok: true; kind: 'case'; text: string }
	| { id: number; ok: true; kind: 'clean'; result: CleanResult }
	| { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<PreviewRequest>) => {
	const req = e.data;
	let res: PreviewResponse;
	try {
		if (req.kind === 'count') {
			const stats = textStats(req.text, {
				readingWpm: req.readingWpm,
				speakingWpm: req.speakingWpm,
				keywords: req.keywords
			});
			res = { id: req.id, ok: true, kind: 'count', stats };
		} else if (req.kind === 'case') {
			res = { id: req.id, ok: true, kind: 'case', text: convertCase(req.text, req.mode) };
		} else {
			res = { id: req.id, ok: true, kind: 'clean', result: cleanText(req.text, req.options) };
		}
	} catch (err) {
		res = { id: req.id, ok: false, error: (err as Error).message };
	}
	postMessage(res);
};

// Loaded: the page starts its time limit only now, so a slow first load never counts as a runaway request.
postMessage({ ready: true });
