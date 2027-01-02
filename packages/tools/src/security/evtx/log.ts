/**
 * Windows event logs (.evtx), one or several at once. One pass in slices notes where each event is and what's needed to
 * sort and filter it. An event itself is only read when it's shown.
 */
import { phrase, ToolError } from '@tiffin/core';
import { Column, startsWith } from '../pcap/bytes';
import { UNREADABLE } from './codes';
import { Chunk, CHUNK, elements, fileTime, fileTimeMs, partsText, toXml, type Element, type Part, type Value } from './binxml';

const HEADER = 4096;
/** Chunks that are read at once: 8 MB. */
const SLICE = 128;

export interface LogFile {
	name: string;
	size: number;
	events: number;
	/** Places in the file that couldn't be read. */
	damaged: number;
	/** Events with more in them than was read. */
	cut: number;
	/** There are more events than were read. */
	more: boolean;
}
/** 1: a check by Windows that allowed something, 2: one that refused it. */
export const RESULT = { success: 1, failure: 2 };

export { UNREADABLE };

/** Texts that come again and again, as numbers. 0 is no text. */
export class Words {
	readonly list = [''];
	private readonly numbers = new Map([['', 0]]);
	number(text: string): number {
		let n = this.numbers.get(text);
		if (n === undefined) {
			this.numbers.set(text, (n = this.list.length));
			this.list.push(text);
		}
		return n;
	}
	text(n: number): string {
		return this.list[n] ?? '';
	}
	find(text: string): number | undefined {
		return this.numbers.get(text);
	}
}

/** What's the same in every event, under the names that Windows uses. */
export interface System {
	source: string;
	guid: string;
	id: number;
	version: string;
	level: number;
	task: string;
	opcode: string;
	keywords: string;
	time: number;
	/** With all seven digits after the second. */
	exact: string;
	record: string;
	activity: string;
	process: string;
	thread: string;
	channel: string;
	computer: string;
	user: string;
}
export type Field = [name: string, value: string];
export interface LogEvent extends System {
	/** What this event has to say, as Windows names it. Some old programs give no names. */
	fields: Field[];
	/** The sentence that Windows shows for it. Only events that were forwarded from another computer bring it along. */
	message: string;
}

/** Where a template keeps what's asked of it. Looked up once for each template. */
interface Plan {
	system: Record<keyof typeof PATHS, Part[] | undefined>;
	/** What comes after <System>: elements, and values that bring elements along. */
	rest: Part[];
}
const PATHS: Record<'source' | 'guid' | 'old' | 'id' | 'version' | 'level' | 'task' | 'opcode' | 'keywords' | 'time' | 'record' | 'activity' | 'process' | 'thread' | 'channel' | 'computer' | 'user', [element: string, attribute?: string]> = {
	source: ['Provider', 'Name'],
	guid: ['Provider', 'Guid'],
	old: ['Provider', 'EventSourceName'],
	id: ['EventID'],
	version: ['Version'],
	level: ['Level'],
	task: ['Task'],
	opcode: ['Opcode'],
	keywords: ['Keywords'],
	time: ['TimeCreated', 'SystemTime'],
	record: ['EventRecordID'],
	activity: ['Correlation', 'ActivityID'],
	process: ['Execution', 'ProcessID'],
	thread: ['Execution', 'ThreadID'],
	channel: ['Channel'],
	computer: ['Computer'],
	user: ['Security', 'UserID']
};

/** One event in its chunk: a template with values, or elements of its own. */
export interface Opened {
	chunk: Chunk;
	parts: Part[];
	values: Value[];
	plan: Plan;
}

const plans = new WeakMap<Part[], Plan>();
function planOf(parts: Part[]): Plan | undefined {
	const known = plans.get(parts);
	if (known) return known;
	const event = parts.find((part): part is Element => part.kind === 'element');
	const system = event?.inside.find((part): part is Element => part.kind === 'element' && part.name === 'System');
	if (!event || !system) return undefined;
	const found = {} as Plan['system'];
	for (const [key, [name, attribute]] of Object.entries(PATHS) as [keyof typeof PATHS, [string, string?]][]) {
		const element = system.inside.find((part): part is Element => part.kind === 'element' && part.name === name);
		found[key] = attribute ? element?.attributes.find((one) => one.name === attribute)?.parts : element?.inside;
	}
	const plan = { system: found, rest: event.inside.filter((part) => part !== system && part.kind !== 'text') };
	plans.set(parts, plan);
	return plan;
}

/** The event that starts at `at`, or undefined when it can't be read. */
export function openEvent(chunk: Chunk, at: number): Opened | undefined {
	const size = chunk.size(at);
	const parts = size ? chunk.fragment(at + 24, at + size - 4) : undefined;
	if (!parts) return undefined;
	const filled = parts.find((part) => part.kind === 'filled');
	const [inside, values] = filled?.kind === 'filled' ? [filled.parts, filled.values] : [parts, []];
	const plan = planOf(inside);
	return plan && { chunk, parts, values, plan };
}

const text = ({ chunk, values, plan }: Opened, key: keyof typeof PATHS): string => {
	const parts = plan.system[key];
	return parts ? partsText(chunk, parts, values) : '';
};
/** A number without making a text of it first. */
const figure = ({ chunk, values, plan }: Opened, key: keyof typeof PATHS): number => {
	const parts = plan.system[key];
	if (!parts) return 0;
	const only = parts[0];
	const value = parts.length === 1 && only?.kind === 'slot' ? values[only.index] : undefined;
	return value ? chunk.number(value) : Number(partsText(chunk, parts, values)) || 0;
};
/** When it happened, in milliseconds since 1970. What's written around the event is when it got into this log. */
function timeOf(event: Opened, at: number): number {
	const only = event.plan.system.time?.[0];
	const value = only?.kind === 'slot' ? event.values[only.index] : undefined;
	if (value?.type === 17 && value.end - value.at === 8) return fileTimeMs(event.chunk.b, value.at);
	const ms = Date.parse(text(event, 'time'));
	return Number.isFinite(ms) ? ms : fileTimeMs(event.chunk.b, at + 16);
}
/** Security events are signed by the person they're about. Two bits say how the check ended. */
function resultOf(event: Opened): number {
	const only = event.plan.system.keywords?.[0];
	const value = only?.kind === 'slot' ? event.values[only.index] : undefined;
	const byte = value && value.end - value.at === 8 ? event.chunk.b[value.at + 6]! : Number(BigInt.asUintN(8, hexNumber(text(event, 'keywords')) >> 48n));
	return byte & 0x10 ? RESULT.failure : byte & 0x20 ? RESULT.success : 0;
}
const hexNumber = (value: string): bigint => (/^0x[0-9a-f]{1,16}$/i.test(value) ? BigInt(value) : 0n);

/** How to read the fields of a template, looked up once. */
type FieldPlan = { name: string; parts: Part[] }[];
const fieldPlans = new WeakMap<Element, FieldPlan>();
function fieldsOf(element: Element): FieldPlan {
	const known = fieldPlans.get(element);
	if (known) return known;
	const list: FieldPlan = [];
	const walk = (one: Element, path: string) => {
		for (const { name, parts } of one.attributes) if (name !== 'xmlns' && !name.startsWith('xmlns:') && !(one.name === 'Data' && name === 'Name')) list.push({ name: path ? `${path}@${name}` : name, parts });
		const inside = one.inside.filter((part) => part.kind !== 'text' || part.text.trim());
		for (const part of inside) if (part.kind === 'element') walk(part, part.name === 'Data' ? nameOf(part) : path ? `${path}/${part.name}` : part.name);
		const own = inside.filter((part) => part.kind !== 'element');
		if (own.length) list.push({ name: path, parts: own });
	};
	const nameOf = (one: Element) => one.attributes.find(({ name }) => name === 'Name')?.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('') ?? '';
	walk(element, '');
	fieldPlans.set(element, list);
	return list;
}
const ABOUT = new Set(['EventData', 'UserData', 'ProcessingErrorData', 'BinaryEventData', 'DebugData']);

/** The event's own values one after another. They're only made into text when asked for. */
export function* fieldValues(event: Opened): Generator<{ name: string; parts: Part[]; values: Value[] }> {
	const { chunk, plan, values } = event;
	for (const { element, values: own } of elements(chunk, plan.rest, values)) {
		if (!ABOUT.has(element.name)) continue;
		// Around everything in <UserData> is one more element, with a name that says nothing new.
		if (element.name === 'UserData') {
			for (const inner of elements(chunk, element.inside, own)) for (const one of fieldsOf(inner.element)) yield { ...one, values: inner.values };
		} else for (const one of fieldsOf(element)) yield { ...one, values: own };
	}
}
export function eventFields(event: Opened): Field[] {
	const { chunk } = event;
	const list: Field[] = [];
	for (const { name, parts, values } of fieldValues(event)) {
		const only = parts.length === 1 && parts[0]!.kind === 'slot' ? values[parts[0]!.index] : undefined;
		if (parts.length === 1 && parts[0]!.kind === 'slot') {
			if (only?.type === 33) for (const { element, values: own } of elements(chunk, parts, values)) for (const one of fieldsOf(element)) list.push([[name, element.name, one.name].filter(Boolean).join('/'), partsText(chunk, one.parts, own)]);
			else if (only?.type) for (const text of chunk.texts(only)) list.push([name, text]);
			else if (!(parts[0] as { optional: boolean }).optional || name) list.push([name, '']);
		} else list.push([name, partsText(chunk, parts, values)]);
	}
	return list;
}
/** What the sentence was on the computer that forwarded it. */
function messageOf(event: Opened): string {
	for (const { element, values } of elements(event.chunk, event.plan.rest, event.values))
		if (element.name === 'RenderingInfo')
			for (const part of element.inside) if (part.kind === 'element' && part.name === 'Message') return partsText(event.chunk, part.inside, values);
	return '';
}

interface Hooks {
	progress?(fraction: number): void;
	signal?: AbortSignal;
	/** No more events than this. */
	most?: number;
}
/** Called for each event while the files are read, to note more about it. */
export type Watcher = (event: Opened, row: number) => void;

/** All the events of the files. A row is an event, counted from 0 in the order they were read. */
export class EventLog {
	readonly files: LogFile[] = [];
	readonly words = new Words();
	readonly file = new Column(Uint16Array);
	/** Where the event starts in its file. */
	readonly place = new Column(Float64Array);
	readonly time = new Column(Float64Array);
	readonly id = new Column(Uint16Array);
	readonly level = new Column(Uint8Array);
	readonly result = new Column(Uint8Array);
	readonly source = new Column(Uint32Array);
	readonly channel = new Column(Uint32Array);
	readonly computer = new Column(Uint32Array);
	readonly user = new Column(Uint32Array);
	/** The files themselves, and where the first chunk of each starts. */
	private readonly blobs: { blob: Blob; first: number }[] = [];
	private readonly chunks = new Map<string, Chunk>();

	get length(): number {
		return this.id.length;
	}

	async add(blob: Blob, name: string, watch: Watcher, hooks: Hooks = {}): Promise<LogFile> {
		const head = new Uint8Array(await blob.slice(0, HEADER + 8).arrayBuffer());
		// When the start of a file is lost, its chunks can still be read.
		const first = startsWith(head, HEADER, 'ElfChnk') || startsWith(head, 0, 'ElfFile') ? HEADER : startsWith(head, 0, 'ElfChnk') ? 0 : -1;
		if (first < 0)
			throw startsWith(head, 4, 'LfLe')
				? new ToolError(phrase('“{name}” is a log of Windows XP or 2003 (.evt).', { name }), 'Open it in the Event Viewer of Windows and save it as .evtx.')
				: new ToolError(phrase('“{name}” isn’t a Windows event log (.evtx).', { name }), 'In the Event Viewer of Windows, open a log and choose “Save All Events As”. Or copy a file from C:\\Windows\\System32\\winevt\\Logs.');
		const file: LogFile = { name, size: blob.size, events: 0, damaged: startsWith(head, 0, 'ElfFile') ? 0 : 1, cut: 0, more: false };
		const number = this.files.push(file) - 1;
		this.blobs.push({ blob, first });
		for (let at = first; at < blob.size && !file.more; at += SLICE * CHUNK) {
			hooks.signal?.throwIfAborted();
			hooks.progress?.(at / blob.size);
			const bytes = new Uint8Array(await blob.slice(at, at + SLICE * CHUNK).arrayBuffer());
			for (let from = 0; from < bytes.length && !file.more; from += CHUNK) this.chunk(bytes.subarray(from, from + CHUNK), at + from, number, file, watch, hooks.most ?? Infinity);
		}
		return file;
	}
	private chunk(b: Uint8Array, base: number, number: number, file: LogFile, watch: Watcher, most: number): void {
		if (b.length < 512) return void (b.some((byte) => byte) && file.damaged++);
		const named = startsWith(b, 0, 'ElfChnk');
		// Windows makes files longer before it needs the room.
		if (!named && !b.subarray(0, 1024).some((byte) => byte)) return;
		const chunk = new Chunk(b);
		const free = chunk.u32(48);
		// Behind the last event can be older ones that were given up. They don't count, unless the chunk's start is lost.
		const end = named && free >= 512 && free <= b.length ? free : b.length;
		if (!named) file.damaged++;
		let p = 512;
		while (p + 28 <= end) {
			const size = chunk.size(p);
			if (!size || !(chunk.ended(p, size) || openEvent(chunk, p))) {
				if (named) file.damaged++;
				// The next place where an event starts and ends.
				for (p++; p + 28 <= end; p++) {
					const next = chunk.size(p);
					if (next && chunk.ended(p, next)) break;
				}
				continue;
			}
			if (this.length >= most) return void (file.more = true);
			this.event(chunk, p, base, number, file, watch);
			p += size;
		}
	}
	private event(chunk: Chunk, at: number, base: number, number: number, file: LogFile, watch: Watcher): void {
		const event = openEvent(chunk, at);
		file.events++;
		this.file.push(number);
		this.place.push(base + at);
		this.time.push(event ? timeOf(event, at) : fileTimeMs(chunk.b, at + 16));
		this.id.push(event ? figure(event, 'id') & 0xffff : UNREADABLE);
		this.level.push(event ? figure(event, 'level') : 255);
		this.result.push(event ? resultOf(event) : 0);
		this.source.push(event ? this.words.number(text(event, 'source') || text(event, 'old')) : 0);
		this.channel.push(event ? this.words.number(text(event, 'channel')) : 0);
		this.computer.push(event ? this.words.number(text(event, 'computer')) : 0);
		const row = this.user.push(event ? this.words.number(text(event, 'user')) : 0);
		if (event) watch(event, row);
		else file.damaged++;
		if (event?.chunk.cut) file.cut++;
	}

	/** The chunk that an event is in, and where in it. The last few stay in memory, because neighbours are asked for next. */
	private async home(row: number): Promise<[Chunk, number]> {
		const number = this.file.get(row);
		const place = this.place.get(row);
		const { blob, first } = this.blobs[number]!;
		const base = first + Math.floor((place - first) / CHUNK) * CHUNK;
		const key = `${number}:${base}`;
		let chunk = this.chunks.get(key);
		if (!chunk) {
			chunk = new Chunk(new Uint8Array(await blob.slice(base, base + CHUNK).arrayBuffer()));
			if (this.chunks.size > 15) this.chunks.delete(this.chunks.keys().next().value!);
			this.chunks.set(key, chunk);
		}
		return [chunk, place - base];
	}
	async open(row: number): Promise<Opened | undefined> {
		const [chunk, at] = await this.home(row);
		return openEvent(chunk, at);
	}
	async read(row: number): Promise<LogEvent | undefined> {
		const [chunk, at] = await this.home(row);
		const event = openEvent(chunk, at);
		if (!event) return undefined;
		const time = timeOf(event, at);
		const written = text(event, 'time');
		return {
			source: text(event, 'source') || text(event, 'old'),
			guid: text(event, 'guid'),
			id: figure(event, 'id'),
			version: text(event, 'version'),
			level: figure(event, 'level'),
			task: text(event, 'task'),
			opcode: text(event, 'opcode'),
			keywords: text(event, 'keywords'),
			time,
			exact: written || fileTime(chunk.big(at + 16)),
			record: text(event, 'record') || String(chunk.big(at + 8)),
			activity: text(event, 'activity'),
			process: text(event, 'process'),
			thread: text(event, 'thread'),
			channel: text(event, 'channel'),
			computer: text(event, 'computer'),
			user: text(event, 'user'),
			fields: eventFields(event),
			message: messageOf(event)
		};
	}
	async xml(row: number): Promise<string> {
		const event = await this.open(row);
		return event ? toXml(event.chunk, event.parts) : '';
	}
}
