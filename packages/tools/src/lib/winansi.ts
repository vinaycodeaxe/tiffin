/** Make text drawable with the standard PDF fonts, which only cover Latin (WinAnsi) characters. */

const SUBSTITUTES: Record<string, string> = {
	'₹': 'Rs.',
	'→': '->',
	'←': '<-',
	'≤': '<=',
	'≥': '>=',
	'≠': '!=',
	'✓': 'v',
	'✔': 'v',
	'✗': 'x',
	'−': '-',
	'\u00a0': ' ',
	'\u2009': ' ',
	'\u202f': ' ',
	'\u200b': ''
};

/**
 * Keep supported characters, spell out common symbols (₹ → Rs.), drop accents the font lacks
 * (ő → o) and replace anything else with "?". Returns how many characters were lost.
 */
export function winAnsi(text: string, supported: Set<number>): { text: string; replaced: number } {
	const ok = (s: string) => [...s].every((c) => supported.has(c.codePointAt(0)!));
	let out = '';
	let replaced = 0;
	for (const ch of text) {
		if (ch === '\n' || supported.has(ch.codePointAt(0)!)) {
			out += ch;
			continue;
		}
		const sub = SUBSTITUTES[ch];
		if (sub !== undefined && ok(sub)) {
			out += sub;
			continue;
		}
		const bare = ch.normalize('NFD').replace(/\p{M}/gu, '');
		if (bare && bare !== ch && ok(bare)) {
			out += bare;
			continue;
		}
		out += '?';
		replaced++;
	}
	return { text: out, replaced };
}
