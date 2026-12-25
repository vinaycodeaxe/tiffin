const VIRAMAS = new Set([0x094d, 0x09cd, 0x0a4d, 0x0acd, 0x0b4d, 0x0bcd, 0x0c4d, 0x0ccd, 0x0d3b, 0x0d3c, 0x0d4d]);

/** Combining marks, joiners and variation selectors draw with the character before them. */
export function attaches(cp: number, ch: string): boolean {
	return cp === 0x200c || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef) || /\p{M}/u.test(ch);
}

/**
 * Text split where a line may break inside a word: between letters, never between a letter and its marks
 * and never after a virama or a joiner (so conjuncts such as क्ष stay whole).
 */
export function graphemes(text: string): string[] {
	const out: string[] = [];
	let joins = false;
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (out.length && (joins || attaches(cp, ch))) out[out.length - 1] += ch;
		else out.push(ch);
		joins = VIRAMAS.has(cp) || cp === 0x200d;
	}
	return out;
}

/** Greedy word wrap with a width function; a word wider than a line is split between graphemes. */
export function wrapText(text: string, maxWidth: number, width: (s: string) => number): string[] {
	const out: string[] = [];
	const space = width(' ');
	for (const para of text.replace(/\t/g, ' ').split(/\r\n|\r|\n/)) {
		let line = '';
		let used = 0;
		for (const word of para.split(/ +/)) {
			if (!word) continue;
			const w = width(word);
			if (line && used + space + w <= maxWidth) {
				line += ` ${word}`;
				used += space + w;
				continue;
			}
			if (line) out.push(line);
			line = word;
			used = w;
			if (w <= maxWidth) continue;
			const parts = graphemes(word);
			let i = 0;
			while (i < parts.length) {
				// The most graphemes that fit (at least one, so a single wide letter still makes progress).
				let lo = 1;
				let hi = parts.length - i;
				// From where it's wider than two lines, nothing fits. Measuring the whole rest for every line would take minutes.
				let far = 1;
				while (far <= hi && width(parts.slice(i, i + far).join('')) <= maxWidth * 2) far *= 2;
				while (lo < hi) {
					const mid = (lo + hi + 1) >> 1;
					if (mid < far && width(parts.slice(i, i + mid).join('')) <= maxWidth) lo = mid;
					else hi = mid - 1;
				}
				line = parts.slice(i, i + lo).join('');
				i += lo;
				if (i < parts.length) out.push(line);
			}
			used = width(line);
		}
		out.push(line);
	}
	return out;
}
