/** One event with everything in it, and what its codes and numbers stand for. */
import { ToolError } from '@tiffin/core';
import type { LogFacts } from './facts';
import { LOGON_TYPES, reason } from './codes';
import { known, worded } from './known';
import { UNREADABLE, type EventLog, type LogEvent } from './log';

export interface EventValue {
	name: string;
	value: string;
	/** What a code or number in it stands for. */
	note: string;
}
export interface EventView extends Omit<LogEvent, 'fields'> {
	row: number;
	file: string;
	result: number;
	/** The name behind the account's number in `user`. */
	who: string;
	means: string;
	values: EventValue[];
	xml: string;
}

const CODE = /^(?:Status|SubStatus|FailureCode|ResultCode|Result Code)$/;
const SID = /^S-1-[\d-]+$/;

function noteOf(name: string, value: string, event: LogEvent, facts: LogFacts): string {
	if (SID.test(value)) return facts.nameOf(value) ?? '';
	if (name === 'LogonType') return LOGON_TYPES[Number(value)] ?? '';
	if (CODE.test(name)) {
		const code = Number(value);
		return (code && reason(code, event.id === 4768 || event.id === 4769 || event.id === 4771)) || '';
	}
	const words = worded(value);
	return words === value ? '' : words.replace(/\s+/g, ' ').trim();
}

export async function viewEvent({ log, facts }: { log: EventLog; facts: LogFacts }, row: number): Promise<EventView> {
	const event = log.id.get(row) === UNREADABLE ? undefined : await log.read(row);
	if (!event) throw new ToolError('This event is damaged. Only the time when it was written can be read.');
	const { fields, ...rest } = event;
	return {
		...rest,
		row,
		file: log.files[log.file.get(row)]!.name,
		result: log.result.get(row),
		who: facts.nameOf(event.user) ?? '',
		means: known(event.source, event.id)?.means ?? '',
		values: fields.map(([name, value]) => ({ name, value, note: noteOf(name, value, event, facts) })),
		xml: await log.xml(row)
	};
}
