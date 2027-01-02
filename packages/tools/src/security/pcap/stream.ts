/** Conversations as they were said, and files that were sent in them. */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { words } from './bytes';
import type { Capture, Hooks } from './capture';
import { decode, Frame } from './decode';
import type { WebFact } from './facts';
import { bodyOf, fileName, headEnd, headerOf, looksLikeRequest, looksLikeResponse, readHead } from './http';
import { Order } from './order';
import { NOTE } from './notes';
import { KIND } from './scan';

/** What one side said before the other answered. */
export interface Turn {
	/** 0: who asked. 1: who answered. */
	side: 0 | 1;
	packet: number;
	/** Seconds after the first packet of the recording. */
	time: number;
	bytes: Uint8Array;
	/** So many bytes before this weren't recorded. */
	missing: number;
}
export interface Conversation {
	turns: Turn[];
	/** There's more than was asked for. */
	more: boolean;
}

/** The packets of a conversation, in order. */
export function packetsOf(capture: Capture, talk: number, from = 0): number[] {
	const { index } = capture;
	const list: number[] = [];
	const last = index.talks.span.get(2 * talk + 1);
	for (let i = Math.max(from, index.talks.span.get(2 * talk)); i <= last; i++) if (index.talk.get(i) === talk) list.push(i);
	return list;
}

/** Both sides of a conversation with their bytes in order. `limit`: about how many bytes to read. */
export async function conversation(capture: Capture, talk: number, limit: number, hooks?: Hooks): Promise<Conversation> {
	const { index } = capture;
	const { talks } = index;
	const turns: Turn[] = [];
	const parts: Uint8Array[][] = [];
	let size = 0;
	let more = false;
	const client = talks.client(talk);
	const tcp = talks.kind.get(talk) === KIND.tcp;
	const add = (side: 0 | 1, bytes: Uint8Array, packet: number, missing: number) => {
		const last = turns.at(-1);
		// Datagrams stay apart, because each one is a message.
		if (tcp && last?.side === side && !missing) parts.at(-1)!.push(bytes);
		else {
			turns.push({ side, packet, time: index.time.get(packet) / 1e9, bytes, missing });
			parts.push([bytes]);
		}
		size += bytes.length;
	};
	const gaps = [0, 0];
	const orders = ([0, 1] as const).map((side) => {
		const said = (side === client ? 0 : 1) as 0 | 1;
		const order = new Order(
			(b, from, to, packet) => {
				add(said, b.slice(from, to), packet, gaps[side]!);
				gaps[side] = 0;
			},
			(bytes) => (gaps[side] = bytes),
			4 * 1024 * 1024
		);
		return order;
	});
	const frame = new Frame();
	await capture.read(
		packetsOf(capture, talk),
		(packet, b) => {
			const f = decode(b, 0, b.length, index.link(packet), frame);
			const side = index.notes.get(packet) & NOTE.reply ? 1 : 0;
			if (f.data < 0 || f.piece === 2) return;
			if (!tcp) {
				if (f.dataEnd > f.data) add(side === client ? 0 : 1, f.b.slice(f.data, f.dataEnd), packet, 0);
			} else {
				if (f.flags & 2) orders[side]!.expect(f.seq + 1);
				if (!(f.flags & 4)) orders[side]!.push(f.seq + (f.flags & 2 ? 1 : 0), f.b, f.data, f.dataEnd, packet, f.size);
			}
			if (size > limit) {
				more = true;
				return false;
			}
		},
		hooks
	);
	if (!more) for (const order of orders) order.finish();
	turns.forEach((turn, i) => {
		const list = parts[i]!;
		if (list.length < 2) return;
		turn.bytes = join(list);
	});
	return { turns, more };
}

function join(list: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(list.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of list) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/** Everything one side sent, as a file. */
export async function sideOf(capture: Capture, talk: number, side: 0 | 1, hooks: Hooks): Promise<{ blob: Blob; missing: number }> {
	let missing = 0;
	const parts: Blob[] = [];
	await bytesOf(capture, talk, side, 0, (b) => void parts.push(new Blob([b as BlobPart])), (bytes) => void (missing += bytes), hooks);
	return { blob: new Blob(parts), missing };
}

/** Reads one side from a packet on. `each` can return false to stop. `side`: 0 for who asked. */
async function bytesOf(capture: Capture, talk: number, side: 0 | 1, from: number, each: (b: Uint8Array) => boolean | void, gap: (bytes: number) => boolean | void, hooks: Hooks): Promise<void> {
	const { index } = capture;
	const own = index.talks.client(talk) === side ? 0 : 1;
	let going = true;
	const order = new Order(
		(b, from, to) => {
			if (going && each(b.slice(from, to)) === false) going = false;
		},
		(bytes) => {
			if (going && gap(bytes) === false) going = false;
		},
		8 * 1024 * 1024
	);
	const frame = new Frame();
	const list = packetsOf(capture, talk, from).filter((packet) => (index.notes.get(packet) & NOTE.reply ? 1 : 0) === own);
	await capture.read(
		list,
		(packet, b) => {
			const f = decode(b, 0, b.length, index.link(packet), frame);
			if (f.data < 0 || f.piece === 2) return going;
			if (f.inner !== 6) each(f.b.slice(f.data, f.dataEnd));
			else {
				if (f.flags & 2) order.expect(f.seq + 1);
				if (!(f.flags & 4)) order.push(f.seq + (f.flags & 2 ? 1 : 0), f.b, f.data, f.dataEnd, packet, f.size);
			}
			return going;
		},
		hooks
	);
	order.finish();
}

const NOT_THERE = uiLabel('This file isn’t in the recording.');
export interface SentFile {
	name: string;
	type: string;
	blob: Blob;
	/** Bytes that weren't recorded. They're left out. */
	missing: number;
	/** It was sent packed, and couldn't be unpacked. */
	packed: string;
}

/** The content of a web page, picture or download that came over HTTP, or of what was sent there. */
export async function webFile(capture: Capture, fact: WebFact, sent: boolean, hooks: Hooks): Promise<SentFile> {
	const start = sent ? fact.packet : fact.answer;
	if (start < 0) throw new ToolError(NOT_THERE);
	// Several short answers can be in one packet. Ours is the one after those of earlier requests.
	let skip = capture.index.facts.web.filter((other) => other.talk === fact.talk && (sent ? other.packet : other.answer) === start && other.packet < fact.packet).length;
	const body = new Body();
	let waiting = new Uint8Array();
	let missing = 0;
	let name = '';
	let type = '';
	let coding = '';
	await bytesOf(
		capture,
		fact.talk,
		sent ? 0 : 1,
		start,
		(b) => {
			if (body.started) return body.add(b);
			waiting = join([waiting, b]) as Uint8Array<ArrayBuffer>;
			for (let at = 0; at < waiting.length; at++) {
				if (!(sent ? looksLikeRequest(waiting, at, waiting.length) : looksLikeResponse(waiting, at))) continue;
				const end = headEnd(waiting, at, waiting.length);
				if (end < 0) return waiting.length < 1_000_000;
				const head = readHead(waiting, at, end);
				if (!head || (!sent && (head.status !== fact.status || head.status < 200))) continue;
				if (skip-- > 0) continue;
				name = sent ? fileName(fact.target, undefined) : fileName(fact.target, head);
				type = headerOf(head, 'content-type').split(';')[0]!.trim();
				coding = headerOf(head, 'content-encoding').toLowerCase().trim();
				body.start(bodyOf(head, fact.method));
				return body.add(waiting.subarray(end));
			}
			return waiting.length < 1_000_000;
		},
		(bytes) => {
			missing += bytes;
			return body.gap(bytes);
		},
		hooks
	);
	if (!body.started) throw new ToolError(NOT_THERE);
	let blob = new Blob(body.parts as BlobPart[], { type: 'application/octet-stream' });
	let packed = '';
	if (coding && coding !== 'identity' && blob.size) {
		const open = await unpack(blob, coding);
		if (open) blob = open;
		else packed = coding;
	}
	return { name: name || (type.startsWith('text/html') ? 'index.html' : 'file'), type, blob, missing, packed };
}

const MOST = 1024 * 1024 * 1024;
async function unpack(blob: Blob, coding: string): Promise<Blob | undefined> {
	const formats = new Map<string, CompressionFormat[]>([['gzip', ['gzip']], ['x-gzip', ['gzip']], ['deflate', ['deflate', 'deflate-raw']]]);
	for (const format of formats.get(coding) ?? []) {
		const parts: Blob[] = [];
		let size = 0;
		try {
			const reader = blob.stream().pipeThrough(new DecompressionStream(format)).getReader();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) return new Blob(parts, { type: 'application/octet-stream' });
				parts.push(new Blob([value]));
				// A small file can claim to be endless.
				if ((size += value.length) > MOST) return undefined;
			}
		} catch {
			// A file that wasn't recorded to its end still has a start.
			if (size) return new Blob(parts, { type: 'application/octet-stream' });
		}
	}
	return undefined;
}

/** Takes the content of a message out of a stream, with a length, in chunks or up to the end. */
class Body {
	readonly parts: Uint8Array[] = [];
	started = false;
	private left = 0;
	private chunked = false;
	private rest = new Uint8Array();
	private size = 0;

	start(length: number | 'chunked' | 'close'): void {
		this.started = true;
		this.chunked = length === 'chunked';
		this.left = typeof length === 'number' ? length : this.chunked ? 0 : Infinity;
	}
	private take(b: Uint8Array): void {
		if (!b.length) return;
		this.size += b.length;
		if (this.size > MOST) throw new ToolError(phrase('This file is larger than {size} GB, which is too much for this page.', { size: 1 }));
		this.parts.push(b.slice());
	}
	/** Returns false when it's complete. */
	add(b: Uint8Array): boolean {
		if (!this.chunked) {
			const n = Math.min(this.left, b.length);
			this.take(b.subarray(0, n));
			this.left -= n;
			return this.left > 0;
		}
		let data = b;
		if (this.rest.length) {
			data = join([this.rest, b]);
			this.rest = new Uint8Array();
		}
		for (let p = 0; p < data.length; ) {
			if (this.left) {
				const n = Math.min(this.left, data.length - p);
				this.take(data.subarray(p, p + n));
				this.left -= n;
				p += n;
				continue;
			}
			const line = data.indexOf(10, p);
			if (line < 0) {
				if (data.length - p > 1000) return false;
				this.rest = data.slice(p) as Uint8Array<ArrayBuffer>;
				return true;
			}
			const text = words(data, p, line).replace(/·$/, '');
			p = line + 1;
			// The line after each chunk is empty.
			if (!text) continue;
			const size = parseInt(text, 16);
			if (!size) return false;
			this.left = size;
		}
		return true;
	}
	gap(bytes: number): boolean {
		if (!this.started || (this.chunked && bytes > this.left)) return false;
		this.left = Math.max(0, this.left - bytes);
		return true;
	}
}
