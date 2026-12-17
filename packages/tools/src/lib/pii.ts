export type PiiKind = 'email' | 'phone' | 'card' | 'iban' | 'ssn' | 'aadhaar' | 'pan' | 'word';

export interface PiiMatch {
	kind: PiiKind;
	start: number;
	end: number;
	text: string;
}

export interface PiiOptions {
	emails?: boolean;
	phones?: boolean;
	ids?: boolean;
	words?: string[];
}

function luhn(digits: string): boolean {
	let sum = 0;
	let dbl = false;
	for (let i = digits.length - 1; i >= 0; i--) {
		let d = digits.charCodeAt(i) - 48;
		if (dbl) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
		dbl = !dbl;
	}
	return sum % 10 === 0;
}

function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Find personal data in text. Overlapping matches keep the earliest, longest one. */
export function findPii(text: string, opts: PiiOptions): PiiMatch[] {
	const found: PiiMatch[] = [];
	const add = (kind: PiiKind, re: RegExp, accept: (m: string) => boolean = () => true) => {
		for (const m of text.matchAll(re)) {
			const s = m[0];
			if (accept(s)) found.push({ kind, start: m.index!, end: m.index! + s.length, text: s });
		}
	};
	// Don't retry every suffix of a long word with no @.
	if (opts.emails) add('email', /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi);
	if (opts.ids) {
		add('card', /\b(?:\d[ -]?){12,18}\d\b/g, (s) => {
			const d = s.replace(/\D/g, '');
			return d.length >= 13 && d.length <= 19 && luhn(d);
		});
		add('iban', /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g);
		add('ssn', /\b\d{3}-\d{2}-\d{4}\b/g);
		add('aadhaar', /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g);
		add('pan', /\b[A-Z]{5}\d{4}[A-Z]\b/g);
	}
	if (opts.phones) {
		add('phone', /(?<![\w-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d[\d\s.-]{6,16}\d(?![\w-])/g, (s) => {
			const digits = s.replace(/\D/g, '');
			if (digits.length < 8 || digits.length > 15) return false;
			// Avoid dates like 2024-01-31 and plain years/amounts.
			if (/^\d{4}-\d{2}-\d{2}$/.test(s.trim())) return false;
			return true;
		});
	}
	for (const w of opts.words ?? []) {
		const word = w.trim();
		if (word.length < 2) continue;
		add('word', new RegExp(escapeRegex(word), 'gi'));
	}
	found.sort((a, b) => a.start - b.start || b.end - a.end);
	const out: PiiMatch[] = [];
	let lastEnd = -1;
	for (const m of found) {
		if (m.start >= lastEnd) {
			out.push(m);
			lastEnd = m.end;
		}
	}
	return out;
}
