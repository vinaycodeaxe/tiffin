import { HexDocument, type Changed, type Range } from '@tiffin/tools/lib/hex-document';
import type { Query } from '@tiffin/tools/lib/hex-search';
import type { StudioWorker } from '#lib/engine/studio-worker.js';
import type { TFile } from '@tiffin/core';
import { Task } from '../data/task.svelte.js';
import { hexWorker } from './worker.js';

/** Where typing goes: into the numbers, or into the letters beside them. */
export type Side = 'hex' | 'text';

/** What to look for. */
export interface Search {
	kind: Query['kind'];
	text: string;
	matchCase: boolean;
}

/** The file that the first one is compared with. Its byte at `shift` belongs to the first one's at 0. */
export interface Second {
	file: TFile;
	doc: HexDocument;
	shift: number;
}

/** A file that's open in the hex editor, with the chosen bytes. They go from `anchor` to `cursor`, in either direction. */
export class HexEditor {
	readonly doc: HexDocument;
	size = $state(0);
	/** Grows with each change, so that whatever depends on the bytes is made anew. */
	version = $state(0);
	cursor = $state(0);
	anchor = $state(0);
	side = $state<Side>('hex');
	/** Typing moves the rest along, instead of writing over it. */
	inserting = $state(false);
	/** One digit of the byte at the cursor is typed, and the next one completes it. */
	half = $state(false);
	canUndo = $state(false);
	canRedo = $state(false);
	unsaved = $state(false);
	/** Grows with each jump, so the view brings the cursor to its middle. */
	jumps = $state(0);

	readonly start = $derived(Math.min(this.anchor, this.cursor));
	readonly end = $derived(Math.min(this.size, Math.max(this.anchor, this.cursor) + 1));
	readonly count = $derived(Math.max(0, this.end - this.start));

	constructor(
		readonly name: string,
		file?: Blob
	) {
		this.doc = new HexDocument(file);
		this.size = this.doc.size;
	}

	/** The cursor can stand one place behind the last byte, where new ones go. */
	move(to: number, extend = false): void {
		this.half = false;
		this.cursor = Math.max(0, Math.min(Math.floor(to), this.size));
		if (!extend) this.anchor = this.cursor;
	}

	/** Chooses bytes from elsewhere on the page, and shows them. */
	choose(at: number, length = 1): void {
		this.move(at);
		this.cursor = Math.max(this.anchor, Math.min(this.size, at + Math.max(1, length)) - 1);
		this.jumps++;
	}

	all(): void {
		this.anchor = 0;
		this.cursor = Math.max(0, this.size - 1);
		this.half = false;
	}

	private changed(): void {
		this.version++;
		this.size = this.doc.size;
		this.canUndo = this.doc.canUndo;
		this.canRedo = this.doc.canRedo;
		this.unsaved = this.doc.unsaved;
	}

	/** One digit at a time, so two make a byte. */
	digit(value: number): void {
		const at = this.start;
		// Somebody was faster than the file.
		if (at < this.size && !this.doc.peek(at, 1))
			return void this.doc.load(at, 1).then(() => this.digit(value));
		if (this.half) {
			this.doc.amend(Uint8Array.from([(this.doc.peek(at, 1)![0]! & 0xf0) | value]));
			this.half = false;
			this.changed();
			return this.move(at + 1);
		}
		const old = this.inserting || at >= this.size ? 0 : this.doc.peek(at, 1)![0]!;
		const byte = Uint8Array.from([(value << 4) | (old & 15)]);
		if (this.inserting) this.doc.replace(at, this.count > 1 ? this.count : 0, byte);
		else this.doc.overwrite(at, byte);
		this.changed();
		this.cursor = this.anchor = at;
		this.half = true;
	}

	/** Typed letters or pasted bytes: over what's there, or between it. Several chosen bytes make way for them when inserting. */
	type(bytes: Uint8Array): void {
		if (!bytes.length) return;
		const at = this.start;
		if (this.inserting) this.doc.replace(at, this.count > 1 ? this.count : 0, bytes);
		else this.doc.overwrite(at, bytes);
		this.changed();
		this.move(at + bytes.length);
	}

	/** Puts bytes in the place of the chosen ones and leaves them chosen. */
	put(bytes: Uint8Array, how: 'overwrite' | 'insert' | 'replace'): void {
		if (!bytes.length) return;
		const at = this.start;
		this.doc.replace(
			at,
			how === 'overwrite' ? bytes.length : how === 'insert' ? 0 : this.count,
			bytes
		);
		this.changed();
		this.choose(at, bytes.length);
	}

	/** The same bytes over and over, as far as the chosen part goes. */
	fill(bytes: Uint8Array): void {
		const { start, count } = this;
		if (!bytes.length || !count) return;
		this.doc.replace(start, count, bytes, count);
		this.changed();
		this.choose(start, count);
	}

	remove(before = false): void {
		// Half a byte is taken back, and the one in front of it stays.
		if (before && this.half) return this.undo();
		if (before && this.count < 2) {
			if (!this.start) return;
			this.move(this.start - 1);
		}
		if (!this.count) return;
		const at = this.start;
		this.doc.remove(at, this.count);
		this.changed();
		this.move(at);
	}

	undo(): void {
		this.show(this.doc.undo());
	}
	redo(): void {
		this.show(this.doc.redo());
	}
	private show(change: Changed | null): void {
		if (!change) return;
		this.changed();
		this.choose(change.at, change.length);
	}

	saved(): void {
		this.doc.markSaved();
		this.unsaved = false;
	}

	changes(start: number, end: number): Range[] {
		return this.doc.changes(start, end);
	}
}

/** Something the whole file is looked through for, in a worker of its own that goes away after it. */
export class Scan<T> {
	readonly task = new Task();
	result = $state.raw<T>();
	/** The file's version it belongs to. */
	version = $state(-1);
	private readonly worker = hexWorker();

	/** `doing` is said if it takes a moment. True if it came to its end. */
	async run(
		doing: string,
		version: number,
		job: (worker: StudioWorker<'hex'>, progress: (fraction: number) => void) => Promise<T>
	): Promise<boolean> {
		// What was asked before isn't wanted anymore.
		if (this.task.busy) this.worker.cancel();
		const done = await this.task.run(doing, async (progress) => {
			const result = await job(this.worker, progress);
			this.result = result;
			this.version = version;
		});
		return done;
	}

	cancel = (): void => this.worker.cancel();

	clear(): void {
		this.task.clear();
		this.worker.close();
		this.result = undefined;
		this.version = -1;
	}
}
