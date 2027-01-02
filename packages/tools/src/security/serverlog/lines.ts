/** Lines of a text file of any size, also from a .gz file, one block after another. */
import { gunzipped } from '../../lib/gunzip';

const BLOCK = 4 * 1024 * 1024;
/** Longer lines are cut. Nobody writes them, except by mistake or to cause trouble. */
const LONGEST = 262_144;

export interface Hooks {
	progress?(fraction: number): void;
	signal?: AbortSignal;
}

async function* blocks(blob: Blob, packed: boolean, { progress, signal }: Hooks): AsyncGenerator<Uint8Array> {
	if (packed) {
		for await (const block of gunzipped(blob, { progress })) {
			signal?.throwIfAborted();
			yield block;
		}
		return;
	}
	for (let at = 0; at < blob.size; at += BLOCK) {
		signal?.throwIfAborted();
		progress?.(at / blob.size);
		yield new Uint8Array(await blob.slice(at, at + BLOCK).arrayBuffer());
	}
}

/**
 * Calls `use` for each line that isn't empty, as a place in a longer text, because cutting out millions of lines takes
 * longer than reading them. It can return false to stop.
 */
export async function eachLine(blob: Blob, packed: boolean, use: (text: string, from: number, to: number) => boolean | void, hooks: Hooks = {}): Promise<void> {
	let decoder: TextDecoder | undefined;
	let rest = '';
	let skipping = false;
	for await (const block of blocks(blob, packed, hooks)) {
		// Some Windows programs write two bytes for each letter.
		decoder ??= new TextDecoder(block[0] === 0xff && block[1] === 0xfe ? 'utf-16le' : block[0] === 0xfe && block[1] === 0xff ? 'utf-16be' : 'utf-8');
		const text = rest + decoder.decode(block, { stream: true });
		let from = 0;
		for (;;) {
			const end = text.indexOf('\n', from);
			if (end < 0) break;
			const to = text.charCodeAt(end - 1) === 13 ? end - 1 : end;
			if (to > from && !skipping && use(text, from, Math.min(to, from + LONGEST)) === false) return;
			skipping = false;
			from = end + 1;
		}
		rest = text.slice(from);
		if (rest.length > LONGEST) {
			if (!skipping && use(rest, 0, LONGEST) === false) return;
			rest = '';
			skipping = true;
		}
	}
	if (rest && !skipping) use(rest, 0, rest.length);
}

/** A copy of its own. A piece of a longer text would keep all of that in memory. */
export const own = (text: string): string => (text.length < 13 ? text : (JSON.parse(JSON.stringify(text)) as string));

export async function isGzip(blob: Blob): Promise<boolean> {
	const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
	return head[0] === 0x1f && head[1] === 0x8b;
}
