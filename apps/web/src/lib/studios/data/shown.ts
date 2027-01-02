import { formatBytes } from '@tiffin/core';
import type { ShownValue } from '@tiffin/tools/lib/row-export';
import { language, tr } from '#lib/i18n/messages.svelte.js';

/** A stored value as a table cell. NULL, empty text and binary data each look different. */
export const shownCell = (value: ShownValue): string | number | null =>
	value === ''
		? '""'
		: value !== null && typeof value === 'object'
			? tr('{size} of binary data', { size: formatBytes(value.bytes) })
			: value;

export const rowCount = (count: number): string =>
	count === 1 ? tr('One row') : tr('{count} rows', { count: count.toLocaleString(language.intl) });
