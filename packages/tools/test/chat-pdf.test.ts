import { PDFDict, PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../src/lib/chat-export';
import { chatPdf, type ChatHelpers, type ChatLook } from '../src/lib/chat-pdf';
import { ctx, pdfLines } from './helpers';

const DOT = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const at = (day: number, minutes = 0) => Date.UTC(2023, 7, day, 9, minutes);
const look: ChatLook = { title: 'Garden club', about: ['Meera, Arjun', '12 August 2023'], own: 'Arjun', style: 'bubbles', paper: 'a4' };

function helpers() {
	const asked = { emoji: [] as string[], painted: [] as string[], pictures: [] as string[] };
	const draw: ChatHelpers = {
		day: (t) => `${new Date(t).getUTCDate()} August 2023`,
		time: (t) => new Date(t).toISOString().slice(11, 16),
		media: (kind, name) => (kind === 'document' ? `Document: ${name}` : kind),
		edited: 'edited',
		page: (n, count) => `Page ${n} of ${count}`,
		emoji: async (text) => (asked.emoji.push(text), DOT),
		picture: async (name) => (asked.pictures.push(name), name.includes('gone') ? null : { data: DOT, type: 'image/png', width: 400, height: 300 }),
		paint: async (text, { size, width }) => (asked.painted.push(text), [{ data: DOT, width: Math.min(80, width), height: size * 1.5 }])
	};
	return { asked, draw };
}
const make = async (messages: ChatMessage[], more: Partial<ChatLook> = {}) => {
	const { asked, draw } = helpers();
	const bytes = await chatPdf(messages, { ...look, ...more }, draw, ctx());
	return { asked, bytes, pages: (await pdfLines(bytes)).map((lines) => lines.join('\n')) };
};
const images = async (bytes: Uint8Array) => {
	const doc = await PDFDocument.load(bytes);
	return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && (o.dict as PDFDict).get(PDFName.of('Subtype')) === PDFName.of('Image')).length;
};

describe('chats as PDFs', { timeout: 30_000 }, () => {
	it.each(['bubbles', 'list'] as const)('writes who said what and when, in Hindi too: %s', async (style) => {
		const { pages, asked } = await make(
			[
				{ at: at(12), text: 'Meera created this group' },
				{ at: at(12, 1), sender: 'Meera', text: 'Hello! 🌱 Bring:\n- gloves\n\n- water' },
				{ at: at(12, 2), sender: 'Arjun', text: 'नमस्ते, मैं पौधे लाऊँगा 👍🏽', edited: true },
				{ at: at(13), sender: 'Meera', text: 'Rates (₹)', media: { kind: 'document', name: 'rates.pdf' } }
			],
			{ style }
		);
		expect(pages).toHaveLength(1);
		for (const text of ['Garden club', 'Meera, Arjun', '12 August 2023', '13 August 2023', 'Meera created this group', 'Hello!', '- gloves', '- water', 'नमस्ते, मैं पौधे लाऊँगा', '09:02 · edited', 'Document: rates.pdf', 'Rates (₹)', 'Page 1 of 1'])
			expect(pages[0]).toContain(text);
		// Your own bubbles are on the right, without your name.
		expect(pages[0]!.split('Arjun')).toHaveLength(style === 'list' ? 3 : 2);
		expect(asked.emoji).toEqual(['🌱', '👍🏽']);
	});

	it('draws each emoji once, joined ones and flags as one', async () => {
		const { asked } = await make([
			{ at: at(12), sender: 'Meera', text: '👨‍👩‍👧 🇮🇳 1️⃣ ❤️ 😀😀' },
			{ at: at(12), sender: 'Meera', text: '😀 #1 (c) 2023' }
		]);
		expect(asked.emoji).toEqual(['👨‍👩‍👧', '🇮🇳', '1️⃣', '❤️', '😀']);
	});

	it('draws writing it has no font for as pictures, and only that', async () => {
		// Tiffin's font has Hebrew letters, but only a browser puts the time in such a line the right way round.
		const { asked, pages } = await make([{ at: at(12), sender: 'Meera', text: 'آپ کیسے ہیں\nI am fine\nנפגשים ב-18:30' }, { at: at(12), sender: '王芳', text: 'ok' }]);
		expect(asked.painted).toEqual(['آپ کیسے ہیں', 'נפגשים ב-18:30', '王芳']);
		expect(pages[0]).toContain('I am fine');
	});

	it('shows pictures, and says what’s missing', async () => {
		const { bytes, pages, asked } = await make([
			{ at: at(12), sender: 'Meera', text: 'The beds', media: { kind: 'photo', name: 'a.jpg' } },
			{ at: at(12), sender: 'Meera', text: '', media: { kind: 'photo', name: 'gone.jpg' } },
			{ at: at(12), sender: 'Meera', text: '', media: { kind: 'video', name: 'clip.mp4' } }
		]);
		expect(asked.pictures).toEqual(['a.jpg', 'gone.jpg']);
		expect(await images(bytes)).toBeGreaterThan(0);
		expect(pages[0]).toContain('The beds');
		expect(pages[0]).toMatch(/photo[\s\S]*video/);
	});

	it.each(['bubbles', 'list'] as const)('loses nothing across pages, not even in a very long message: %s', async (style) => {
		const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
		const messages = Array.from({ length: 300 }, (_, i): ChatMessage => ({ at: at(12 + Math.floor(i / 40), i % 40), sender: i % 3 ? 'Meera' : 'Arjun', text: i === 150 ? `${long} ${long} ${long}` : `Message number ${i}.` }));
		const { pages } = await make(messages, { style, paper: 'letter' });
		const all = pages.join('\n');
		expect(pages.length).toBeGreaterThan(5);
		for (let i = 0; i < 300; i++) if (i !== 150) expect(all).toContain(`Message number ${i}.`);
		expect(all.match(/word\d+/g)).toHaveLength(1200);
		expect(pages.at(-1)).toContain(`Page ${pages.length} of ${pages.length}`);
	}, 60_000);

	it('keeps an endless word inside its bubble, and survives empty messages', async () => {
		const { pages } = await make([{ at: at(12), sender: 'Meera', text: 'a'.repeat(3000) }, { at: at(12), sender: 'Meera', text: '' }, { at: at(12), sender: 'Meera', text: '\n\n' }]);
		expect(pages.join('').match(/a/g)!.length).toBeGreaterThanOrEqual(3000);
	});

	it('stops when it’s cancelled', async () => {
		const { draw } = helpers();
		const stop = new AbortController();
		stop.abort();
		await expect(chatPdf([{ at: at(12), sender: 'Meera', text: 'x' }], look, draw, { ...ctx(), signal: stop.signal })).rejects.toThrow();
	});
});
