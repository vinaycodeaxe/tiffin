/// <reference lib="webworker" />
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';

import { reviewSpreadsheet, type SpreadsheetReview } from '@tiffin/tools/security/spreadsheet';

export type ReviewRequest = { id: number; blob: Blob };
export type ReviewResponse =
	{ id: number; counts: SpreadsheetReview } | { id: number; error: UiMessage };

self.onmessage = async (e: MessageEvent<ReviewRequest>) => {
	const { id, blob } = e.data;
	try {
		postMessage({ id, counts: await reviewSpreadsheet(blob) } satisfies ReviewResponse);
	} catch (e) {
		const error =
			e instanceof ToolError
				? e.detail
				: uiLabel('Incomplete review. Could not read this workbook.');
		postMessage({ id, error } satisfies ReviewResponse);
	}
};
postMessage({ ready: true });
