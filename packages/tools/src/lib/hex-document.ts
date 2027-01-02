/**
 * A file that's looked at and changed byte by byte. The file itself is never changed or read as a whole: the document is a
 * list of pieces, each of them a part of the file or bytes that were typed. So changes, undo and the saved copy cost the
 * same for a few bytes and for many gigabytes.
 */
import { repeated } from './hex-text';

interface Piece {
	/** Typed or pasted bytes, or nothing for a part of the file. */
	data: Uint8Array | null;
	/** The same bytes where many pieces have them, so that a copy has them only once. */
	shared?: Blob;
	/** Where the piece starts in its data or in the file. */
	start: number;
	length: number;
}

interface Edit {
	/** Where it happened in the document, and how many bytes went and came. */
	at: number;
	removed: number;
	added: number;
	/** The same in the list of pieces. */
	index: number;
	out: Piece[];
	in: Piece[];
}

/** What a step back or forward changed, to show it. */
export interface Changed {
	at: number;
	length: number;
}

/** From `start` up to, but not including, `end`. */
export interface Range {
	start: number;
	end: number;
}

/** The file is read in parts of this size. */
const PAGE = 64 * 1024;
/** How many of them stay in memory: 8 MB. */
const PAGES = 128;
/** A part that's filled with the same bytes is made of pieces of about this size. */
const BLOCK = 4 * 1024 * 1024;

const part = (piece: Piece, from: number, to: number): Piece => ({ ...piece, start: piece.start + from, length: to - from });

export class HexDocument {
	size: number;
	private pieces: Piece[];
	/** Where each piece starts in the document. Made anew after a change. */
	private starts: number[] | null = null;
	private done: Edit[] = [];
	private undone: Edit[] = [];
	/** How many edits there were when it was last saved. -1 when no step leads back there. */
	private saved = 0;
	private whole: Blob | null = null;
	private pages = new Map<number, Uint8Array>();
	private coming = new Map<number, Promise<void>>();

	constructor(readonly file: Blob = new Blob([])) {
		this.size = file.size;
		this.pieces = file.size ? [{ data: null, start: 0, length: file.size }] : [];
	}

	get canUndo(): boolean {
		return this.done.length > 0;
	}
	get canRedo(): boolean {
		return this.undone.length > 0;
	}
	/** Whether something was changed since it was opened or saved. */
	get unsaved(): boolean {
		return this.saved !== this.done.length;
	}

	markSaved(): void {
		this.saved = this.done.length;
	}

	/** Puts `bytes` in the place of `count` bytes, over and over if `length` is more than they have. Past the end, there are fewer to take away. */
	replace(at: number, count: number, bytes: Uint8Array, length = bytes.length): void {
		if (at < 0 || at > this.size) return;
		count = Math.max(0, Math.min(count, this.size - at));
		if (!count && !length) return;
		const { index, within } = this.pieceAt(at);
		const out: Piece[] = [];
		// How far the pieces that go reach from here. Some of the first and of the last one comes back.
		let reach = -within;
		while (reach < count) {
			const piece = this.pieces[index + out.length]!;
			out.push(piece);
			reach += piece.length;
		}
		const added: Piece[] = [];
		if (within) added.push(part(out[0]!, 0, within));
		const data = length > bytes.length ? repeated(bytes, Math.min(length, Math.ceil(BLOCK / bytes.length) * bytes.length)) : bytes.slice();
		const shared = length > data.length ? new Blob([data]) : undefined;
		for (let done = 0; done < length; done += data.length) added.push({ data, shared, start: 0, length: Math.min(data.length, length - done) });
		if (reach > count) added.push(part(out.at(-1)!, out.at(-1)!.length - (reach - count), out.at(-1)!.length));
		const edit: Edit = { at, removed: count, added: length, index, out, in: added };
		this.do(edit);
		// The way back to what was saved is gone with the steps that were taken back.
		if (this.saved > this.done.length) this.saved = -1;
		this.undone = [];
		this.done.push(edit);
	}

	/** Writes over the bytes that are there, and on past the end. */
	overwrite(at: number, bytes: Uint8Array): void {
		this.replace(at, bytes.length, bytes);
	}

	insert(at: number, bytes: Uint8Array): void {
		this.replace(at, 0, bytes);
	}

	remove(at: number, count: number): void {
		this.replace(at, count, new Uint8Array(0));
	}

	/** Other bytes for the last edit, as with the second digit of a byte, so that one step back takes both. */
	amend(bytes: Uint8Array): void {
		const last = this.done.at(-1);
		if (!last) return;
		this.undo();
		this.replace(last.at, last.removed, bytes);
	}

	undo(): Changed | null {
		const edit = this.done.pop();
		if (!edit) return null;
		this.do({ ...edit, removed: edit.added, added: edit.removed, out: edit.in, in: edit.out });
		this.undone.push(edit);
		return { at: edit.at, length: edit.removed };
	}

	redo(): Changed | null {
		const edit = this.undone.pop();
		if (!edit) return null;
		this.do(edit);
		this.done.push(edit);
		return { at: edit.at, length: edit.added };
	}

	private do({ index, out, in: added, removed, added: more }: Edit): void {
		this.pieces.splice(index, out.length, ...added);
		this.size += more - removed;
		this.starts = this.whole = null;
	}

	/** The piece with the byte at this place, and how far into it that is. At the end: the place after the last one. */
	private pieceAt(at: number): { index: number; within: number } {
		if (!this.starts) {
			let sum = 0;
			this.starts = this.pieces.map(({ length }) => (sum += length) - length);
		}
		let low = 0;
		let high = this.pieces.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (this.starts[middle]! + this.pieces[middle]!.length <= at) low = middle + 1;
			else high = middle;
		}
		return { index: low, within: low < this.pieces.length ? at - this.starts[low]! : 0 };
	}

	/** The document as it is now. It's made of parts of the file, so it takes no memory to speak of. */
	blob(): Blob {
		return (this.whole ??= new Blob(this.pieces.map(({ data, shared, start, length }) => (data && !shared ? data.subarray(start, start + length) : (shared ?? this.file).slice(start, start + length)) as BlobPart)));
	}

	/** Bytes from the document, or fewer at its end. */
	async read(start: number, length: number): Promise<Uint8Array> {
		return new Uint8Array(await this.blob().slice(start, start + length).arrayBuffer());
	}

	/** Bytes that are in memory already, or nothing. `load` brings them there. For a screenful, not for long parts. */
	peek(start: number, length: number): Uint8Array | null {
		const end = Math.min(this.size, start + length);
		const bytes = new Uint8Array(Math.max(0, end - start));
		let { index, within } = this.pieceAt(start);
		for (let at = start; at < end; index++, within = 0) {
			const piece = this.pieces[index]!;
			const count = Math.min(piece.length - within, end - at);
			const from = piece.start + within;
			if (piece.data) bytes.set(piece.data.subarray(from, from + count), at - start);
			else if (!this.copy(from, count, bytes, at - start)) return null;
			at += count;
		}
		return bytes;
	}

	private copy(from: number, count: number, into: Uint8Array, at: number): boolean {
		for (let number = Math.floor(from / PAGE); number * PAGE < from + count; number++) {
			const page = this.pages.get(number);
			if (!page) return false;
			// The ones used last stay longest.
			this.pages.delete(number);
			this.pages.set(number, page);
			const start = Math.max(from, number * PAGE);
			const end = Math.min(from + count, (number + 1) * PAGE);
			into.set(page.subarray(start - number * PAGE, end - number * PAGE), at + start - from);
		}
		return true;
	}

	/** Reads what `peek` needs for these bytes. */
	async load(start: number, length: number): Promise<void> {
		const end = Math.min(this.size, start + length);
		const waiting: Promise<void>[] = [];
		let { index, within } = this.pieceAt(start);
		for (let at = start; at < end; index++, within = 0) {
			const piece = this.pieces[index]!;
			const count = Math.min(piece.length - within, end - at);
			if (!piece.data)
				for (let number = Math.floor((piece.start + within) / PAGE); number * PAGE < piece.start + within + count; number++) waiting.push(this.page(number));
			at += count;
		}
		await Promise.all(waiting);
	}

	private page(number: number): Promise<void> {
		if (this.pages.has(number)) return Promise.resolve();
		let coming = this.coming.get(number);
		if (!coming) {
			coming = this.file
				.slice(number * PAGE, (number + 1) * PAGE)
				.arrayBuffer()
				.then((data) => {
					this.pages.set(number, new Uint8Array(data));
					for (const old of this.pages.keys()) {
						if (this.pages.size <= PAGES) break;
						this.pages.delete(old);
					}
				})
				.finally(() => this.coming.delete(number));
			this.coming.set(number, coming);
		}
		return coming;
	}

	/** Which of these bytes aren't from the file. */
	changes(start: number, end: number): Range[] {
		const out: Range[] = [];
		let { index } = this.pieceAt(start);
		for (; index < this.pieces.length && this.starts![index]! < end; index++) {
			if (!this.pieces[index]!.data) continue;
			const from = Math.max(start, this.starts![index]!);
			const to = Math.min(end, this.starts![index]! + this.pieces[index]!.length);
			const last = out.at(-1);
			if (last?.end === from) last.end = to;
			else out.push({ start: from, end: to });
		}
		return out;
	}

	/** Places between these bytes where some of the file's were taken out. */
	cuts(start: number, end: number): number[] {
		const out: number[] = [];
		let { index } = this.pieceAt(start);
		const last = this.pieces.length;
		for (; index <= last; index++) {
			const at = index < last ? this.starts![index]! : this.size;
			if (at > end) break;
			if (at < start || (index < last && this.pieces[index]!.data)) continue;
			// Since the file's last bytes before here: how many of its own are left out, and how many others are in their place.
			let before = index - 1;
			let instead = 0;
			while (before >= 0 && this.pieces[before]!.data) instead += this.pieces[before--]!.length;
			const from = before < 0 ? 0 : this.pieces[before]!.start + this.pieces[before]!.length;
			const to = index < last ? this.pieces[index]!.start : this.file.size;
			if (to - from > instead) out.push(at);
		}
		return out;
	}
}
