import type { UiMessage } from '@tiffin/core';

/** A finding in words: what it is, what it can mean and what to do. Technical evidence stays as it is. */
export interface Told {
	title: UiMessage;
	hint: UiMessage;
	evidence: string[];
}
