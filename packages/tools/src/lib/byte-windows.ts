/** Large files, looked through from one end to the other without having them in memory. */

export interface ByteWindow {
	/** Where the window's own bytes start in the file. */
	at: number;
	/** Its own bytes, with some before and after them. */
	bytes: Uint8Array;
	/** Where its own start and end in `bytes`. */
	from: number;
	to: number;
}

const SIZE = 4 * 1024 * 1024;

/** The windows of a file. Each is read while the one before it is being worked on. */
export async function* windows(
	blob: Blob,
	{ before = 0, after = 0, size = SIZE, start = 0, progress }: { before?: number; after?: number; size?: number; start?: number; progress?: (done: number) => void } = {}
): AsyncGenerator<ByteWindow> {
	const read = async (at: number): Promise<ByteWindow | undefined> => {
		if (at >= blob.size) return undefined;
		const from = Math.min(before, at);
		const end = Math.min(blob.size, at + size);
		const bytes = new Uint8Array(await blob.slice(at - from, end + after).arrayBuffer());
		return { at, bytes, from, to: from + end - at };
	};
	let next = read(start);
	for (let at = start; ; at += size) {
		const window = await next;
		if (!window) return;
		next = read(at + size);
		// If nobody asks for it after all, its failure isn't one.
		next.catch(() => {});
		yield window;
		progress?.(Math.min(1, (at + size) / blob.size));
	}
}

/** A list of places that grows without an object for each. */
export class Places {
	private places = new Float64Array(1024);
	private lengths = new Uint32Array(1024);
	private kinds = new Uint8Array(1024);
	count = 0;

	add(at: number, length: number, kind = 0): void {
		if (this.count === this.places.length) {
			const more = <T extends Float64Array | Uint32Array | Uint8Array>(old: T): T => {
				const grown = new (old.constructor as new (n: number) => T)(old.length * 2);
				grown.set(old);
				return grown;
			};
			[this.places, this.lengths, this.kinds] = [more(this.places), more(this.lengths), more(this.kinds)];
		}
		this.places[this.count] = at;
		this.lengths[this.count] = length;
		this.kinds[this.count++] = kind;
	}

	/** As they were added. */
	listed(): PlaceList {
		return { at: this.places.subarray(0, this.count), length: this.lengths.subarray(0, this.count), kind: this.kinds.subarray(0, this.count) };
	}

	/** In the order of their places. */
	sorted(): PlaceList {
		const order = Uint32Array.from({ length: this.count }, (_, i) => i).sort((a, b) => this.places[a]! - this.places[b]!);
		return { at: Float64Array.from(order, (i) => this.places[i]!), length: Uint32Array.from(order, (i) => this.lengths[i]!), kind: Uint8Array.from(order, (i) => this.kinds[i]!) };
	}
}

export interface PlaceList {
	at: Float64Array;
	length: Uint32Array;
	kind: Uint8Array;
}
