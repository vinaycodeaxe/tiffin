/**
 * Finds many words at once in the bytes of a file, whatever their case (Aho-Corasick). One pass over the bytes says which of
 * the rules are worth trying and where, so most of a file is never looked at twice.
 */
export class WordSearch {
	/** Which letter a byte is. 0 stands for all bytes that no word has. */
	private readonly letters = new Uint8Array(256);
	private readonly count: number;
	/** Where each letter leads from each state. */
	private readonly next: Uint16Array;
	/** States from this one on end a word. */
	private readonly firstEnd: number;
	private readonly ends: number[][];

	constructor(private readonly words: readonly string[]) {
		let letters = 0;
		for (const word of words)
			for (const c of word) {
				const code = c.charCodeAt(0);
				if (this.letters[code]) continue;
				this.letters[code] = ++letters;
				this.letters[c.toUpperCase().charCodeAt(0)] = letters;
			}
		const width = (this.count = letters + 1);
		const tree: Int32Array[] = [];
		const ends: number[][] = [];
		const add = () => (ends.push([]), tree.push(new Int32Array(width).fill(-1)) - 1);
		add();
		words.forEach((word, i) => {
			let state = 0;
			for (const c of word) {
				const letter = this.letters[c.charCodeAt(0)]!;
				if (tree[state]![letter]! < 0) tree[state]![letter] = add();
				state = tree[state]![letter]!;
			}
			ends[state]!.push(i);
		});
		// Where no word goes on, the search continues with the longest end of it that starts another word.
		const back = new Int32Array(tree.length);
		const queue = [0];
		for (const state of queue)
			for (let letter = 0; letter < width; letter++) {
				const other = state ? tree[back[state]!]![letter]! : 0;
				const to = tree[state]![letter]!;
				if (to < 0) tree[state]![letter] = other;
				else {
					back[to] = other;
					ends[to]!.push(...ends[other]!);
					queue.push(to);
				}
			}
		const order = queue.filter((s) => !ends[s]!.length);
		this.firstEnd = order.length;
		order.push(...queue.filter((s) => ends[s]!.length));
		const place = new Int32Array(tree.length);
		order.forEach((state, i) => (place[state] = i));
		const next = (this.next = new Uint16Array(tree.length * width));
		order.forEach((state, i) => tree[state]!.forEach((to, letter) => (next[i * width + letter] = place[to]!)));
		this.ends = order.slice(this.firstEnd).map((state) => ends[state]!);
	}

	/** Calls `found` with each word and where it starts, in the order in which they end. */
	search(bytes: Uint8Array, found: (word: number, at: number) => void, from = 0, to = bytes.length): void {
		const { letters, next, count, firstEnd, ends, words } = this;
		let state = 0;
		for (let i = from; i < to; i++) {
			state = next[state * count + letters[bytes[i]!]!]!;
			if (state >= firstEnd) for (const word of ends[state - firstEnd]!) found(word, i + 1 - words[word]!.length);
		}
	}
}
