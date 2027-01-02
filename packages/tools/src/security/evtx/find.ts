/** Which events fit, and what's shown of them in a table. */
import type { LogFacts } from './facts';
import { known, worded } from './known';
import { eventFields, RESULT, UNREADABLE, type EventLog, type Field, type LogEvent, type Opened } from './log';

export interface Wanted {
	/** All of these words are in the event. Words in quotes stay together. */
	text: string;
	/** A level's number, `failure` or `success`, or nothing for all. */
	level: string;
	source: string;
	/** Event IDs and ranges, such as "4624, 4720-4726". */
	ids: string;
	user: string;
	/** Milliseconds since 1970. */
	from?: number;
	to?: number;
	newest: boolean;
}
export const anything: Wanted = { text: '', level: '', source: '', ids: '', user: '', newest: true };

interface Hooks {
	progress?(fraction: number): void;
	signal?: AbortSignal;
}

const wordsOf = (text: string): string[] => [...text.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)].map((match) => (match[1] ?? match[2]!).trim()).filter(Boolean);
/** Undefined: every ID fits. */
export function idsOf(text: string): ((id: number) => boolean) | undefined {
	const ranges = [...text.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)].map(([, from, to]) => [Number(from), Number(to ?? from)] as const);
	return ranges.length ? (id) => ranges.some(([from, to]) => id >= from && id <= to) : undefined;
}

/** The rows that fit, in order of time. */
export async function find(log: EventLog, wanted: Wanted, { progress, signal }: Hooks = {}): Promise<Uint32Array> {
	const ids = idsOf(wanted.ids);
	const words = wordsOf(wanted.text);
	const source = wanted.source ? log.words.find(wanted.source) : undefined;
	const user = wanted.user.toLowerCase();
	const users = user ? new Set(log.words.list.flatMap((name, n) => (name.toLowerCase() === user || name.toLowerCase().endsWith(`\\${user}`) ? [n] : []))) : undefined;
	const { level, from = -Infinity, to = Infinity } = wanted;
	const result = level === 'failure' ? RESULT.failure : level === 'success' ? RESULT.success : 0;
	let rows: number[] = [];
	for (let i = 0; i < log.length; i++) {
		const time = log.time.get(i);
		if (time < from || time > to) continue;
		if (ids && !ids(log.id.get(i))) continue;
		if (wanted.source && log.source.get(i) !== source) continue;
		if (users && !users.has(log.user.get(i))) continue;
		if (result ? log.result.get(i) !== result : level && (log.level.get(i) || 4) !== Number(level)) continue;
		rows.push(i);
	}
	if (words.length) {
		const fits: number[] = [];
		for (let n = 0; n < rows.length; n++) {
			if (!(n & 1023)) {
				signal?.throwIfAborted();
				progress?.(n / rows.length);
			}
			const event = await log.open(rows[n]!);
			if (event && matches(log, rows[n]!, event, words)) fits.push(rows[n]!);
		}
		rows = fits;
	}
	const way = wanted.newest ? -1 : 1;
	return Uint32Array.from(rows).sort((a, b) => way * (log.time.get(a) - log.time.get(b) || a - b));
}
function matches(log: EventLog, row: number, event: Opened, words: string[]): boolean {
	const around = `${log.id.get(row)}\n${log.words.text(log.source.get(row))}\n${log.words.text(log.channel.get(row))}\n${log.words.text(log.computer.get(row))}\n${log.words.text(log.user.get(row))}`.toLowerCase();
	let inside: string | undefined;
	return words.every((word) => around.includes(word) || (inside ??= eventFields(event).flat().join('\n').toLowerCase()).includes(word));
}

/** What a table shows of an event. */
export interface EventRow {
	row: number;
	/** UNREADABLE when nothing but its time could be read. */
	id: number;
	time: number;
	level: number;
	result: number;
	source: string;
	channel: string;
	computer: string;
	user: string;
	/** What it means, when that's known. */
	means: string;
	/** The values that say most about it, or the sentence that came along. */
	gist: string;
}

/** For some events, a few values say it all. For the others, the first ones have to do. */
const TELLING: Record<string, string[]> = {
	4624: ['TargetUserName', 'IpAddress', 'WorkstationName'],
	4625: ['TargetUserName', 'IpAddress', 'WorkstationName'],
	4634: ['TargetUserName'],
	4647: ['TargetUserName'],
	4648: ['SubjectUserName', 'TargetUserName', 'TargetServerName', 'ProcessName'],
	4672: ['SubjectUserName'],
	4688: ['CommandLine', 'NewProcessName'],
	4689: ['ProcessName'],
	4697: ['ServiceName', 'ServiceFileName'],
	4698: ['TaskName'],
	4702: ['TaskName'],
	4720: ['TargetUserName', 'SubjectUserName'],
	4728: ['MemberName', 'MemberSid', 'TargetUserName'],
	4732: ['MemberName', 'MemberSid', 'TargetUserName'],
	4756: ['MemberName', 'MemberSid', 'TargetUserName'],
	4768: ['TargetUserName', 'IpAddress'],
	4769: ['TargetUserName', 'ServiceName', 'IpAddress'],
	4771: ['TargetUserName', 'IpAddress'],
	4776: ['TargetUserName', 'Workstation'],
	5140: ['SubjectUserName', 'ShareName', 'IpAddress'],
	5145: ['SubjectUserName', 'ShareName', 'RelativeTargetName', 'IpAddress'],
	5156: ['Application', 'DestAddress', 'DestPort']
};
/** These are for programs, or are said by another value already. */
const DULL = /^(?:Binary|RuleName|UtcTime|ProcessId|HandleId|KeyLength|IpPort)$|(?:Sid|LogonId|Guid|DomainName|ProcessID)$/;
const SHORT = 240;
const short = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT)}…` : text).replace(/\s+/g, ' ');

export function gistOf(event: Pick<LogEvent, 'id' | 'fields' | 'message'>, secure: boolean, name: (sid: string) => string | undefined): string {
	const good = event.fields.filter(([, value]) => value && value !== '-' && value !== '0x0');
	const telling = secure ? TELLING[event.id] : undefined;
	if (!telling && event.message) return short(event.message.split('\n', 1)[0]!);
	const list: Field[] = telling ? telling.flatMap((wanted) => good.filter(([one]) => one === wanted)) : good.filter(([one]) => !DULL.test(one)).slice(0, 6);
	return short([...new Set(list.map(([, value]) => worded(name(value) ?? value).trim()))].join(' · '));
}

export async function rowsOf(log: EventLog, facts: LogFacts, rows: Iterable<number>): Promise<EventRow[]> {
	const list: EventRow[] = [];
	for (const row of rows) {
		const source = log.words.text(log.source.get(row));
		const id = log.id.get(row);
		const event = id === UNREADABLE ? undefined : await log.read(row);
		const user = log.words.text(log.user.get(row));
		list.push({
			row,
			id,
			time: log.time.get(row),
			level: log.level.get(row),
			result: log.result.get(row),
			source,
			channel: log.words.text(log.channel.get(row)),
			computer: log.words.text(log.computer.get(row)),
			user: facts.nameOf(user) ?? user,
			means: known(source, id)?.means ?? '',
			gist: event ? gistOf(event, source === 'Microsoft-Windows-Security-Auditing', (sid) => facts.nameOf(sid)) : ''
		});
	}
	return list;
}
