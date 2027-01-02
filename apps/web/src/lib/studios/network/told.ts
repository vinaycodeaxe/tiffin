import { uiLabel, type UiMessage } from '@tiffin/core';
import { UNSEEN } from '@tiffin/tools/security/unseen';

/** A finding in words: what it is, what it can mean and what to do. Technical evidence stays as it is. */
export interface Told {
	title: UiMessage;
	hint: UiMessage;
	evidence: string[];
}
/** What comes after the findings, or in their place. `unseen`: something couldn't be read, or how to say so. */
export const endOf = (unseen: boolean | UiMessage): UiMessage =>
	unseen === true
		? UNSEEN
		: unseen || uiLabel('No warning signs found. That doesn’t prove that everything is fine.');
