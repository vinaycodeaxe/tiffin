import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { isLoadFailure, loadError } from '#lib/offline.js';

/** Why a page can't be shown. */
export interface PreviewProblem {
	text: UiMessage;
	/** Code or a font didn't download, so trying again may help. Otherwise something on the page has to change. */
	retry: boolean;
}

export function previewProblem(error: unknown): PreviewProblem {
	const known = error instanceof ToolError;
	// The font loaders say this in their advice.
	const offline = known && !!error.hint?.startsWith('Check your connection');
	const retry = offline || isLoadFailure(String(error));
	return {
		text:
			known || retry
				? loadError(error)
				: uiLabel('Could not lay out this page. Try other settings.'),
		retry
	};
}
