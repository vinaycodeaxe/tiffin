/**
 * A chat as a PDF to read or print: a bubble for each message, or a compact list. Text is real text wherever
 * Tiffin has a font for its script. Fonts don't have emoji, so those are small pictures in the line, and so is
 * writing in other scripts; the page draws both (`ChatHelpers`).
 */
import { PDFDocument, rgb, type Color, type PDFImage, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, type RunContext } from '@tiffin/core';
import type { ChatMessage, MediaKind } from './chat-export';
import { savePdf } from './pdf';
import { pdfTextFonts, type PdfTextFonts, type TextStyle } from './pdf-text';
import { throwIfAborted, tick } from './util';
import { wrapText } from './wrap';

export interface ChatLook {
	title: string;
	/** Lines under the title: who's in it and when. */
	about: string[];
	/** Whose messages go on the right. */
	own?: string;
	style: 'bubbles' | 'list';
	paper: 'a4' | 'letter';
}

export interface Picture {
	data: Uint8Array;
	type: 'image/jpeg' | 'image/png';
	/** Pixels. */
	width: number;
	height: number;
}

export interface ChatHelpers {
	day(at: number): string;
	time(at: number): string;
	/** Stands in for a file that isn't shown. */
	media(kind: MediaKind, name?: string): string;
	/** Behind the time of an edited message. */
	edited: string;
	page(number: number, count: number): string;
	/** An emoji or symbol, as a square picture. */
	emoji(text: string): Promise<Uint8Array | null>;
	/** A picture that came with the chat; null when it can't be shown. */
	picture(name: string): Promise<Picture | null>;
	/** Writing in a script Tiffin has no font for: one picture for each line, sizes in points. */
	paint(text: string, style: { size: number; width: number; bold: boolean; color: string }): Promise<{ data: Uint8Array; width: number; height: number }[] | null>;
}

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGIN = 42;
const TOP = 48;
const BOTTOM = 52;

const hex = (color: string): Color => rgb(parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255);
const INK = '#1b1f24';
const FAINT = '#5b6470';
const LINE = '#cfd5dc';
/** Dark enough to read on paper and on the bubbles, and different enough to tell people apart. */
const PEOPLE = ['#0b6e4f', '#9a3412', '#1d4ed8', '#7e22ce', '#b91c1c', '#0e7490', '#854d0e', '#be185d', '#3f6212', '#4338ca'];
const OWN = '#e6f4d7';
const OTHER = '#f1f3f5';

const EMOJI =
	/(?:\p{RI}{2}|[0-9#*]\ufe0f?\u20e3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier})|\p{Extended_Pictographic}(?=\u200d))(?:\p{Emoji_Modifier}|\ufe0f)?(?:\u200d\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?)*[\u{e0020}-\u{e007f}]*)/gu;
/** Emoji take part in line breaking as characters of the private use area. */
const FIRST = 0xe000;
const LAST = 0xf8ff;
const STANDS_FOR = /[\ue000-\uf8ff]/;
const WIDE = 1.25;
/** Hebrew, Arabic and the scripts between them. Only a browser puts numbers and Latin words in them in order. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** Something on a line of its own: a line of text, or a picture. */
interface Piece {
	width: number;
	height: number;
	/** @param left where the space for it starts, @param top the height its upper edge is at */
	draw(page: PDFPage, left: number, top: number): void;
}

class Typesetter {
	private readonly emoji: string[] = [];
	private readonly places = new Map<string, number>();
	private readonly pictures = new Map<string, PDFImage | null>();
	private readonly widths = new Map<string, number>();

	constructor(
		private readonly doc: PDFDocument,
		private readonly fonts: PdfTextFonts,
		private readonly helpers: ChatHelpers,
		/** Characters the fonts don't have. */
		private readonly missing: ReadonlySet<string>
	) {}

	/** The text with a stand-in for each emoji and missing symbol. */
	private encode(text: string): string {
		const stand = (emoji: string) => {
			let at = this.places.get(emoji);
			if (at === undefined) {
				if (this.emoji.length > LAST - FIRST) return '';
				at = this.emoji.push(emoji) - 1;
				this.places.set(emoji, at);
			}
			return String.fromCharCode(FIRST + at);
		};
		const plain = text.replace(/[\ue000-\uf8ff]/g, '').replace(EMOJI, stand);
		return this.missing.size ? [...plain].map((ch) => (this.missing.has(ch) && !/[\p{L}\p{M}\p{C}]/u.test(ch) ? stand(ch) : ch)).join('') : plain;
	}

	width(text: string, size: number, style: TextStyle = {}): number {
		let sum = 0;
		for (const part of text.split(/([\ue000-\uf8ff])/)) {
			if (!part) continue;
			if (STANDS_FOR.test(part)) {
				sum += WIDE * size;
				continue;
			}
			const key = `${style.bold ? 'b' : 'r'}${part}`;
			let em = this.widths.get(key);
			if (em === undefined) {
				em = this.fonts.measure(part, 100, style) / 100;
				if (this.widths.size > 60_000) this.widths.clear();
				this.widths.set(key, em);
			}
			sum += em * size;
		}
		return sum;
	}

	private async picture(emoji: string): Promise<PDFImage | null> {
		let image = this.pictures.get(emoji);
		if (image === undefined) {
			const data = await this.helpers.emoji(emoji);
			image = data ? await this.doc.embedPng(data) : null;
			this.pictures.set(emoji, image);
		}
		return image;
	}

	/** Text broken into lines of at most this width. */
	async lines(text: string, o: { size: number; width: number; height: number; color: string; bold?: boolean; center?: boolean }): Promise<Piece[]> {
		const out: Piece[] = [];
		const { size, color, bold = false } = o;
		const paint = hex(color);
		for (const paragraph of text.split('\n')) {
			if (!paragraph.trim()) {
				out.push({ width: 0, height: o.height * 0.6, draw() {} });
				continue;
			}
			if (RIGHT_TO_LEFT.test(paragraph) || (this.missing.size && [...paragraph].some((ch) => this.missing.has(ch) && /[\p{L}\p{M}]/u.test(ch)))) {
				const painted = await this.helpers.paint(paragraph, { size, width: o.width, bold, color });
				if (painted) {
					for (const { data, width, height } of painted) {
						const image = await this.doc.embedPng(data);
						out.push({ width, height, draw: (page, left, top) => page.drawImage(image, { x: left + (o.center ? (o.width - width) / 2 : 0), y: top - height, width, height }) });
					}
					continue;
				}
			}
			for (const line of wrapText(this.encode(paragraph), o.width, (s) => this.width(s, size, { bold }))) {
				const parts = line.split(/([\ue000-\uf8ff])/).filter(Boolean);
				const images = new Map<string, PDFImage | null>();
				for (const part of parts) if (STANDS_FOR.test(part)) images.set(part, await this.picture(this.emoji[part.charCodeAt(0) - FIRST]!));
				const width = this.width(line, size, { bold });
				out.push({
					width,
					height: o.height,
					draw: (page, left, top) => {
						let x = left + (o.center ? (o.width - width) / 2 : 0);
						// Letters sit in the middle of the line, with room for what hangs below.
						const y = top - o.height / 2 - size * 0.34;
						for (const part of parts) {
							const image = images.get(part);
							if (image) page.drawImage(image, { x: x + size * 0.04, y: y - size * 0.2, width: size * 1.17, height: size * 1.17 });
							else if (!STANDS_FOR.test(part) && part.trim()) this.fonts.draw(page, part, { x, y, size, color: paint, bold });
							x += this.width(part, size, { bold });
						}
					}
				});
			}
		}
		return out;
	}
}

/** A rectangle with round corners, as an SVG path from its top left corner. */
const rounded = (w: number, h: number, r: number) => `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;

export async function chatPdf(messages: ChatMessage[], look: ChatLook, helpers: ChatHelpers, ctx: Pick<RunContext, 'assetUrl' | 'signal' | 'progress'>): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle(look.title);
	doc.setProducer('Tiffin');
	doc.setCreator('Tiffin');
	/** Each day's label, once: they're the same for every message of a day. */
	const days = new Map<number, string>();
	const dayOf = (at: number) => {
		const key = Math.floor(at / 86_400_000);
		if (!days.has(key)) days.set(key, helpers.day(at));
		return days.get(key)!;
	};
	/** Everything that will be drawn, so the right fonts are there. */
	const written = function* () {
		yield look.title;
		yield* look.about;
		for (const m of messages) {
			yield m.text;
			if (m.sender) yield m.sender;
			if (m.media) yield helpers.media(m.media.kind, m.media.name);
		}
		yield `${helpers.time(0)} ${helpers.time(43_200_000)} ${helpers.edited} ${helpers.page(1, 2)} 0123456789`;
		for (const m of messages) dayOf(m.at);
		yield* days.values();
	};
	const plain = new Set<string>();
	for (const text of written()) for (const line of text.replace(EMOJI, ' ').split('\n')) if (!RIGHT_TO_LEFT.test(line)) plain.add(line);
	const fonts = await pdfTextFonts(doc, ctx, plain, { bold: true });
	const missing = new Set(fonts.unsupported(plain, { bold: true }).filter((ch) => !/\s/.test(ch)));
	const type = new Typesetter(doc, fonts, helpers, missing);

	const [width, height] = PAPER[look.paper];
	const column = width - 2 * MARGIN;
	let page = doc.addPage([width, height]);
	let y = height - TOP;
	const room = () => y - BOTTOM;
	const turn = () => {
		page = doc.addPage([width, height]);
		y = height - TOP;
	};
	const need = (space: number) => {
		if (room() < space) turn();
	};
	/** One under the other in the middle of the page. */
	const centred = (pieces: Piece[], left: number) => {
		for (const piece of pieces) {
			need(piece.height);
			piece.draw(page, left, y);
			y -= piece.height;
		}
	};

	for (const piece of await type.lines(look.title, { size: 18, width: column, height: 24, color: INK, bold: true })) {
		piece.draw(page, MARGIN, y);
		y -= piece.height;
	}
	for (const about of look.about)
		for (const piece of await type.lines(about, { size: 9.5, width: column, height: 13.5, color: FAINT })) {
			need(piece.height);
			piece.draw(page, MARGIN, y);
			y -= piece.height;
		}
	y -= 6;
	page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.7, color: hex(LINE) });
	y -= 10;

	const list = look.style === 'list';
	const size = list ? 9.5 : 10.5;
	const leading = list ? 13.5 : 15.5;
	const colors = new Map<string, string>();
	const colorOf = (name: string) => {
		if (!colors.has(name)) colors.set(name, PEOPLE[colors.size % PEOPLE.length]!);
		return colors.get(name)!;
	};
	const small = 7.5;
	/** A list has the time in a column of its own. */
	const indent = list ? 44 : 0;
	const most = list ? column - indent : column * 0.7;
	const pad = list ? 0 : 8;

	let day = '';
	let speaker: string | undefined;
	let last = 0;
	for (const [index, m] of messages.entries()) {
		if (index % 50 === 0) {
			throwIfAborted(ctx.signal);
			ctx.progress((index / messages.length) * 0.92, phrase('Message {index} of {count}', { index: index + 1, count: messages.length }));
			await tick();
		}
		const today = dayOf(m.at);
		if (today !== day) {
			day = today;
			speaker = undefined;
			y -= 6;
			// A day doesn't start on the last line of a page.
			need(70);
			const [label] = await type.lines(today, { size: 8.5, width: column, height: 16, color: FAINT, bold: true, center: !list });
			if (label) {
				if (!list) page.drawSvgPath(rounded(label.width + 20, 17, 8.5), { x: (width - label.width) / 2 - 10, y: y + 0.5, borderColor: hex(LINE), borderWidth: 0.7 });
				label.draw(page, MARGIN, y);
			}
			y -= 24;
		}
		if (!m.sender) {
			speaker = undefined;
			const wide = list ? most : column * 0.8;
			const text = m.text || (m.media ? helpers.media(m.media.kind, m.media.name) : '');
			centred(await type.lines(text, { size: 8.5, width: wide, height: 12, color: FAINT, center: !list }), list ? MARGIN + indent : (width - wide) / 2);
			y -= 6;
			continue;
		}

		const own = m.sender === look.own;
		const pieces: Piece[] = [];
		const inner = most - 2 * pad;
		if (m.sender !== speaker || m.at - last > 20 * 60_000) {
			if (speaker !== undefined && m.sender !== speaker) y -= 4;
			if (!own || list) pieces.push(...(await type.lines(m.sender, { size: list ? 9.5 : 9, width: inner, height: 13, color: colorOf(m.sender), bold: true })));
		}
		speaker = m.sender;
		last = m.at;
		const names = pieces.length;
		let bare = false;
		if (m.media) {
			const picture = m.media.name && /^(photo|sticker|gif)$/.test(m.media.kind) ? await helpers.picture(m.media.name) : null;
			if (picture) {
				const image = picture.type === 'image/png' ? await doc.embedPng(picture.data) : await doc.embedJpg(picture.data);
				const box = m.media.kind === 'sticker' ? 90 : list ? 150 : Math.min(230, inner);
				const scale = Math.min(box / picture.width, (box * 1.15) / picture.height, 0.75);
				const [w, h] = [picture.width * scale, picture.height * scale];
				bare = m.media.kind === 'sticker' && !m.text;
				pieces.push({ width: w, height: h + 5, draw: (p, left, top) => p.drawImage(image, { x: left, y: top - h - 1, width: w, height: h }) });
			} else pieces.push(...(await type.lines(helpers.media(m.media.kind, m.media.name), { size: size - 1, width: inner, height: leading, color: FAINT })));
		}
		if (m.text) pieces.push(...(await type.lines(m.text, { size, width: inner, height: leading, color: INK })));
		if (!m.text && !m.media) pieces.push({ width: 0, height: leading, draw() {} });

		const stamp = `${helpers.time(m.at)}${m.edited ? ` · ${helpers.edited}` : ''}`;
		const [time] = await type.lines(stamp, { size: small, width: column, height: 10, color: FAINT });
		if (list) {
			// The time stands beside the first line of the message, below the name.
			const drop = pieces.slice(0, names).reduce((n, p) => n + p.height, 0);
			need(Math.min(drop + pieces[names]!.height, 60));
			pieces.forEach((piece, i) => {
				need(piece.height);
				if (i === names) time?.draw(page, MARGIN, y - (leading - 10) / 2 - 0.4);
				piece.draw(page, i < names ? MARGIN : MARGIN + indent, y);
				y -= piece.height;
			});
			y -= 2;
			continue;
		}

		const end = pieces.at(-1)!;
		const stampWidth = time?.width ?? 0;
		const beside = end.height <= leading && end.width + 10 + stampWidth <= inner;
		const widest = Math.max(...pieces.map((p) => p.width), beside ? end.width + 10 + stampWidth : stampWidth);
		const wide = widest + 2 * pad;
		const left = own ? width - MARGIN - wide : MARGIN;
		const foot = beside ? 5 : 15;
		const whole = pieces.reduce((n, p) => n + p.height, 0) + 5 + foot;
		// Keep it on one page if it fits on one, unless that would leave a large gap.
		if (whole > room() && (whole < 220 || room() < 60)) turn();
		for (let i = 0; i < pieces.length; ) {
			let count = 0;
			let tall = 5;
			while (i + count < pieces.length && (count === 0 || tall + pieces[i + count]!.height + foot <= room())) tall += pieces[i + count++]!.height;
			const done = i + count === pieces.length;
			tall += done ? foot : 5;
			if (!bare) page.drawSvgPath(rounded(wide, tall, 7), { x: left, y, color: hex(own ? OWN : OTHER) });
			let top = y - 5;
			for (const piece of pieces.slice(i, i + count)) {
				piece.draw(page, left + pad, top);
				top -= piece.height;
			}
			if (done && time) time.draw(page, left + wide - pad - stampWidth, y - tall + (beside ? 5 + leading / 2 + 4 : 13));
			y -= tall;
			i += count;
			if (!done) turn();
		}
		y -= 4;
	}

	const pages = doc.getPages();
	for (const [i, sheet] of pages.entries()) {
		const [label] = await type.lines(helpers.page(i + 1, pages.length), { size: 8, width: column, height: 10, color: FAINT, center: true });
		label?.draw(sheet, MARGIN, 34);
	}
	throwIfAborted(ctx.signal);
	ctx.progress(0.95, 'Writing the PDF');
	return savePdf(doc);
}
