import { renderMessage, ToolError } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { cleaner, documentColours, INK, linked, linkFor, prose, SOFT, tint, withRegion } from '../src/lib/document-text';
import { openWork, PHOTO, readPhoto, saveWork, tidy } from '../src/lib/work-file';
import { MUTED } from '../src/lib/resume-pages';

const channel = (n: number) => (n / 255 <= 0.03928 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4);
const light = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16))) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
	const [dark, pale] = [light(a), light(b)].sort((x, y) => x - y) as [number, number];
	return (pale + 0.05) / (dark + 0.05);
};

describe('colours', () => {
	it('are readable on white and on the panels in the same colour', () => {
		for (const { id, value } of documentColours)
			for (const paper of ['#ffffff', tint(value, 0.1)]) {
				expect(contrast(value, paper), id).toBeGreaterThanOrEqual(5.5);
				for (const grey of [INK, SOFT, MUTED]) expect(contrast(grey, paper), `${grey} on ${id}`).toBeGreaterThanOrEqual(4.5);
			}
	});
});

describe('text', () => {
	it('links addresses and phone numbers, and nothing that could run or mislead', () => {
		expect(linkFor('asha.verma@example.com')).toBe('mailto:asha.verma@example.com');
		expect(linkFor('+91 98765 43210')).toBe('tel:+919876543210');
		expect(linkFor('linkedin.com/in/example')).toBe('https://linkedin.com/in/example');
		for (const text of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://example.com@evil.example/', 'Pune, India', '2019', 'a@b'])
			expect(linkFor(text), text).toBeUndefined();
		expect(linked('See https://example.com/a (or asha@example.com).')).toEqual([
			{ text: 'See ' }, { text: 'https://example.com/a', href: 'https://example.com/a' }, { text: ' (or ' }, { text: 'asha@example.com', href: 'mailto:asha@example.com' }, { text: ').' }
		]);
		// A Hindi full stop isn't part of an address either.
		expect(linked('ईमेल asha@example.com।').at(1)).toEqual({ text: 'asha@example.com', href: 'mailto:asha@example.com' });
	});

	it('makes a list of several lines, and keeps a single one as a sentence', () => {
		expect(prose(['First class'], true)).toEqual([{ kind: 'text', text: 'First class' }]);
		expect(prose(['One', 'Two'], true)).toEqual([{ kind: 'points', items: [{ text: 'One' }, { text: 'Two' }] }]);
		expect(prose(['Intro', '- One', '• Two'], true)).toEqual([{ kind: 'text', text: 'Intro' }, { kind: 'points', items: [{ text: 'One' }, { text: 'Two' }] }]);
	});

	it('keeps typed numbers: those that count up as the points’ own, and any other in the text', () => {
		const numbered = { kind: 'points', items: [{ number: '1.', text: 'Staatsexamen: 9,5 Punkte' }, { number: '2.', text: 'Staatsexamen: 8,1 Punkte' }] };
		expect(prose(['1. Staatsexamen: 9,5 Punkte', '2. Staatsexamen: 8,1 Punkte'], true)).toEqual([numbered]);
		expect(prose(['Jura', '1. Staatsexamen: 9,5 Punkte', '2. Staatsexamen: 8,1 Punkte'], false)).toEqual([{ kind: 'text', text: 'Jura' }, numbered]);
		const ordinals = ['1. Staatsexamen: 9,5 Punkte', '3. Platz beim Landeswettbewerb', '15. August 2019 bis heute'];
		expect(prose(ordinals, true)).toEqual([{ kind: 'points', items: ordinals.map((text) => ({ text })) }]);
		expect(prose(ordinals.slice(1, 2), true)).toEqual([{ kind: 'text', text: ordinals[1] }]);
		expect(prose(['- 3. Platz', '- Jugend forscht'], true)).toEqual([{ kind: 'points', items: [{ text: '3. Platz' }, { text: 'Jugend forscht' }] }]);
	});

	it('drops what can’t be printed or seen, and keeps the joiners that Indian scripts need', () => {
		expect(cleaner(new Set(['🙂'])).line(' Asha 🙂 Verma\n(Pune) ')).toBe('Asha Verma (Pune)');
		// A number stays without its keycap, and nothing unseen is left of an emoji.
		expect(cleaner(new Set(['\u20e3', '👩', '💻'])).line('1️⃣ Asha 👩‍💻')).toBe('1 Asha');
		expect(tidy('a\u202eb\u200bc\u0007d\r\ne')).toBe('abcd\ne');
		expect(tidy('क्\u200dष')).toBe('क्\u200dष');
	});

	it('gives a language its region, the reader’s own if they have one', () => {
		expect(withRegion('en', ['hi-IN', 'en-IN', 'en-US'])).toBe('en-IN');
		expect(withRegion('en')).toBe('en-US');
		expect(withRegion('hi', ['en-GB'])).toBe('hi-IN');
		expect(withRegion('pt-BR', ['pt-PT'])).toBe('pt-BR');
	});
});

describe('saved work', () => {
	const said = (run: () => unknown) => {
		try {
			run();
		} catch (error) {
			if (error instanceof ToolError) return [error.message, error.hint && renderMessage(error.hint)].join(' ');
			throw error;
		}
		return 'opened';
	};

	it('says what is wrong with a file it can’t open', () => {
		for (const text of ['', 'not json', '[]', 'null', '{}', '{"tiffin":"resume","version":1}', '{"tiffin":"resume","version":1,"work":[]}', '{"tiffin":"other","version":1,"work":{}}'])
			expect(said(() => openWork('resume', text)), text).toContain('Choose a file you saved with “Resume and CV maker”');
		expect(said(() => openWork('resume', saveWork('biodata', {})))).toContain('“Marriage biodata maker”');
		expect(said(() => openWork('resume', '{"tiffin":"resume","version":2,"work":{}}'))).toContain('newer version');
		expect(said(() => openWork('resume', '{"tiffin":"resume","version":"1","work":{}}'))).not.toBe('opened');
	});

	it('takes only photos it made itself: a JPEG of its own size', () => {
		const jpeg = (width: number, height: number) =>
			`data:image/jpeg;base64,${btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9))}`;
		const good = jpeg(PHOTO.width, PHOTO.height);
		expect(readPhoto(good)).toBe(good);
		for (const bad of [
			jpeg(20_000, 20_000), 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.jpg', 'data:image/jpeg;base64,%%%', `${good}${'A'.repeat(1_500_000)}`, 7, null
		]) expect(readPhoto(bad)).toBe('');
	});
});
