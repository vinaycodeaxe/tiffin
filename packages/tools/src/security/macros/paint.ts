/** Code in colours, line by line, read the same way as by the part that explains it: what's grey there never runs. */
import { statements } from './code';

export interface Piece {
	kind: 'note' | 'text' | 'number' | 'key' | '';
	text: string;
}

const KEYS = new Set(
	`as boolean byref byte byval call case class const currency date declare dim do double each else elseif empty end enum erase error event exit explicit false for friend function get global gosub goto if
	implements in integer is let lib like long longlong longptr loop me mod new next not nothing null object on option optional or and paramarray preserve private property ptrsafe public raiseevent redim
	resume return select set single static step stop string sub then to true type typeof until variant wend while with withevents xor`.split(/\s+/)
);

export function paint(code: string, formula = false): Piece[][] {
	const lines: Piece[][] = [[]];
	const add = (kind: Piece['kind'], text: string) => {
		for (const [i, part] of text.split('\n').entries()) {
			if (i) lines.push([]);
			if (!part) continue;
			const last = lines.at(-1)!.at(-1);
			if (last?.kind === kind) last.text += part;
			else lines.at(-1)!.push({ kind, text: part });
		}
	};
	let at = 0;
	const word = (own: string, kind: Piece['kind']) => (kind || !KEYS.has(own.toLowerCase()) ? kind : 'key');
	/** What the reader leaves out: spaces, and words that only hold a statement together, such as Then. */
	const between = (to: number) => {
		for (const [own] of code.slice(at, to).matchAll(/\w+|\W+/g)) add(formula ? '' : word(own, ''), own);
		at = to;
	};
	for (const tokens of statements(code, formula))
		for (const { kind, from, to } of tokens) {
			between(from);
			const own = code.slice(from, to);
			add(kind === 'word' ? (formula ? '' : word(own, '')) : kind === 'sign' ? '' : kind, own);
			at = to;
		}
	between(code.length);
	return lines;
}
