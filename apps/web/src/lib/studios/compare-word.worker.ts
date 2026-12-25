/// <reference lib="webworker" />
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { compareWord, type Comparison, type CompareOptions } from '@tiffin/tools/lib/word-compare';

interface Version {
	blob: Blob;
	name: string;
}
export type CompareRequest = { id: number; first: Version; second: Version } & CompareOptions;
export type CompareResponse = { id: number; result: Comparison } | { id: number; error: UiMessage };

const read = async ({ blob, name }: Version) => ({
	bytes: new Uint8Array(await blob.arrayBuffer()),
	name
});

self.onmessage = async ({ data }: MessageEvent<CompareRequest>) => {
	const { id, first, second, changes, labels } = data;
	try {
		const result = compareWord(await read(first), await read(second), { changes, labels });
		postMessage({ id, result } satisfies CompareResponse);
	} catch (e) {
		const error =
			e instanceof ToolError
				? e.description
				: uiLabel(
						'Couldn’t compare these documents. One may be damaged, or too large for this device. Open both in Word, save new copies and try again.'
					);
		postMessage({ id, error } satisfies CompareResponse);
	}
};
postMessage({ ready: true });
