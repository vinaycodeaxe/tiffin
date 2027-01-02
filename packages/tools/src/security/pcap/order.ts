interface Piece {
	seq: number;
	bytes: Uint8Array;
	packet: number;
}

/** More than a fast connection has on its way at any time. */
const FAR = 2 ** 26;

/** Puts one direction of a TCP connection in order: pieces can come late, twice or never. */
export class Order {
	private next = -1;
	private later: Piece[] = [];
	private begun = false;
	/** Bytes that wait for earlier ones. */
	held = 0;
	/** `gap`: this many bytes were never recorded. `most`: how many bytes may wait for an earlier piece. */
	constructor(
		private readonly out: (b: Uint8Array, from: number, to: number, packet: number) => void,
		private readonly gap: (bytes: number, packet: number) => void,
		private readonly most: number
	) {}

	/** What the first byte's number will be, known from the packet that opens the connection. */
	expect(seq: number): void {
		if (this.next < 0) this.next = seq >>> 0;
	}
	/** `size`: how many bytes were sent, when the recording kept only some of them. */
	push(seq: number, b: Uint8Array, from: number, to: number, packet: number, size = to - from): void {
		if (from >= to) return;
		if (this.next < 0) this.next = seq;
		let ahead = (seq - this.next) | 0;
		// The opening can belong to another attempt, and nothing that's so far back can be a repetition.
		if (this.begun ? ahead < -FAR : ahead < -1 || ahead > FAR) {
			this.finish();
			this.next = seq;
			ahead = 0;
		}
		if (ahead > 0) {
			this.later.push({ seq, bytes: b.slice(from, to), packet });
			this.held += to - from;
			if (this.held > this.most || this.later.length > 1000) this.jump();
			return;
		}
		if (-ahead >= to - from) return;
		this.take(b, from - ahead, to, packet);
		const cut = size - (to - from);
		if (cut > 0) {
			this.gap(cut, packet);
			this.next = (this.next + cut) >>> 0;
		}
		if (this.later.length) this.drain();
	}
	/** Nothing more comes, so what's waiting is handed over with its gaps. */
	finish(): void {
		while (this.later.length) this.jump();
	}
	private take(b: Uint8Array, from: number, to: number, packet: number): void {
		this.begun = true;
		this.next = (this.next + to - from) >>> 0;
		this.out(b, from, to, packet);
	}
	private drain(): void {
		for (let again = true; again; ) {
			again = false;
			for (let i = 0; i < this.later.length; i++) {
				const { seq, bytes, packet } = this.later[i]!;
				const ahead = (seq - this.next) | 0;
				if (ahead > 0) continue;
				this.later.splice(i--, 1);
				this.held -= bytes.length;
				if (-ahead >= bytes.length) continue;
				this.take(bytes, -ahead, bytes.length, packet);
				again = true;
			}
		}
	}
	private jump(): void {
		const first = this.later.reduce((a, b) => (((b.seq - a.seq) | 0) < 0 ? b : a));
		this.gap((first.seq - this.next) >>> 0, first.packet);
		this.next = first.seq;
		this.drain();
	}
}
