import { uiLabel } from '@tiffin/core';
import { LEVELS, LOGON_TYPES, reason } from '@tiffin/tools/security/evtx/codes';
import { tr } from '#lib/i18n/messages.svelte.js';

/** How somebody signed in. */
export const viaText = (via: number): string =>
	tr(
		LOGON_TYPES[via] ??
			(via === 101 ? uiLabel('Remote Desktop') : via === 100 ? uiLabel('To the domain') : '')
	);
/** Why it failed. Windows' own codes don't overlap with those for a domain. */
export const reasonText = (code: number): string =>
	tr(reason(code) ?? reason(code, true) ?? `0x${code.toString(16)}`);
/** A level, or how a check ended. */
export const levelText = (level: number, result: number): string =>
	tr(
		result === 2
			? uiLabel('Failure')
			: result === 1
				? uiLabel('Success')
				: (LEVELS[level] ?? LEVELS[4])
	);

/**
 * The search for a value. Quotes hold its words together, so of one with quotes of its own, such as a command line, only
 * the longest part is looked for.
 */
export const sought = (value: string): string => {
	const parts = value.slice(0, 200).split('"');
	return `"${parts.reduce((a, b) => (b.length > a.length ? b : a))}"`;
};
