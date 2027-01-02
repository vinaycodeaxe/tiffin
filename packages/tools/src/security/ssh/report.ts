/** A table of the keys for other programs. Private keys are never in it. */
import { renderMessage, type UiMessage } from '@tiffin/core';
import { safeCell } from '../../lib/formula-guard';
import { toCsv } from '../../lib/pdf-tables';
import type { Entry } from './list';

export const keyTable = (entries: Entry[], say: (message: UiMessage) => string = renderMessage) => toCsv([
	['file', 'line', 'type', 'name', 'options', 'fingerprint', 'private key', 'notes'],
	...entries.map((e) => [e.file, String(e.line), e.type, e.hidden ? '|1|…' : e.title, e.options, e.fingerprint, e.isPrivate ? 'yes' : '', e.notes.map((n) => say(n.text)).join(' ')].map(safeCell))
]);
