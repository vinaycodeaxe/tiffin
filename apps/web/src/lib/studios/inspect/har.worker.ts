/// <reference lib="webworker" />
// Cleans a network recording off the main thread: large ones take seconds. The text stays in this worker, and it
// goes away with it.
import type { UiMessage } from '@tiffin/core';
import {
	cleanHar,
	countText,
	harError,
	type HarOptions,
	type HarReport
} from '@tiffin/tools/security/har';

export type HarRequest =
	| { id: number; type: 'clean'; source: Blob; options: HarOptions }
	| { id: number; type: 'count'; find: string };
export type HarResponse =
	| { id: number; type: 'cleaned'; blob: Blob; report: HarReport }
	| { id: number; type: 'counted'; count: number }
	| { id: number; type: 'failed'; error: UiMessage };

let cleaned = '';

self.onmessage = async ({ data }: MessageEvent<HarRequest>) => {
	const { id } = data;
	let response: HarResponse;
	try {
		if (data.type === 'count')
			response = { id, type: 'counted', count: countText(cleaned, data.find) };
		else {
			cleaned = '';
			const { text, report } = cleanHar(await data.source.text(), data.options);
			cleaned = text;
			response = {
				id,
				type: 'cleaned',
				blob: new Blob([text], { type: 'application/har+json' }),
				report
			};
		}
	} catch (error) {
		response = { id, type: 'failed', error: harError(error) };
	}
	postMessage(response);
};

postMessage({ ready: true });
