/**
 * Reads the chats WhatsApp exports: a text file, alone or in a ZIP with the chat's pictures. The format isn't
 * documented and changes with the phone, its language and its clock:
 *
 *   iPhone   [12/08/23, 9:41:05 PM] Meera: See you at five
 *            12/08/17, 9:41:05 PM: Meera: See you at five (before 2018)
 *   Android  12/08/23, 9:41 pm - Meera: See you at five
 *
 * so this goes by the shape of the lines. Nothing here keeps or sends anything: text in, messages out.
 */
import { ToolError } from '@tiffin/core';

export type DateOrder = 'dmy' | 'mdy' | 'ymd';

export type MediaKind = 'photo' | 'sticker' | 'gif' | 'video' | 'voice' | 'audio' | 'contact' | 'document' | 'media';

export interface ChatMedia {
	kind: MediaKind;
	/** The file's name in the ZIP. Exports without media only say that there was something. */
	name?: string;
}

export interface ChatMessage {
	/** The time on the phone's clock, as if it were UTC, in milliseconds. */
	at: number;
	/** Missing for notices such as “Meera joined”. */
	sender?: string;
	text: string;
	media?: ChatMedia;
	edited?: boolean;
}

export interface Chat {
	messages: ChatMessage[];
	/** Everyone who wrote something, in order of appearance. */
	senders: { name: string; count: number }[];
	order: DateOrder;
	/** The dates could be read in another order too: worth a look. */
	unsure: boolean;
}

export interface ReadOptions {
	/** Overrules what the dates suggest. */
	order?: DateOrder;
	/** Files that came with the chat. */
	files?: Iterable<string>;
	/** The visitor's language and region, for dates that say nothing by themselves. */
	locale?: string;
}

// ── Lines ──────────────────────────────────────────────────────────────────

/** Bulgarian puts “г.” behind the year. */
const DATE = '(\\d{1,4})\\s?([./年년-])\\s?(\\d{1,2})\\s?[./月월-]\\s?(\\d{1,4})(\\s?[.日일])?(?:\\s?г\\.)?';
/** 21:41, 21.41 or, in Canadian French, 21 h 41 min 5 s. */
const TIME = '(\\d{1,2})(?:[:.]|\\sh\\s)(\\d{2})(?:(?:[:.]|\\smin\\s)(\\d{1,2})(?:\\ss)?)?';
/** AM or PM in any language, before or after the time, or a word such as “at”. */
const WORD = '[^\\d\\[\\]<>:,-]{1,16}?';
const WHEN = `${DATE}(?:,\\s?|\\s|)(?:(${WORD})\\s?)?${TIME}(?:\\s?(${WORD}))?`;
/** The same in Vietnamese, with an empty group to keep the numbering. */
const TIME_FIRST = `${TIME},?\\s()${DATE}`;

interface LineShape {
	pattern: RegExp;
	iphone: boolean;
	timeFirst?: true;
}
const SHAPES: LineShape[] = [
	{ pattern: new RegExp(`^\\[${WHEN}\\]\\s?`, 'u'), iphone: true },
	{ pattern: new RegExp(`^${WHEN}\\s-\\s`, 'u'), iphone: false },
	{ pattern: new RegExp(`^${WHEN}:\\s`, 'u'), iphone: true },
	{ pattern: new RegExp(`^\\[${TIME_FIRST}\\]\\s?`, 'u'), iphone: true, timeFirst: true },
	{ pattern: new RegExp(`^${TIME_FIRST}\\s-\\s`, 'u'), iphone: false, timeFirst: true }
];

/** Direction marks and other characters that don't show. */
const UNSEEN = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
/** Without the marks that only steer the direction of writing. WhatsApp puts them around names and numbers. */
export const unmarked = (text: string) => text.replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');

// eslint-disable-next-line no-control-regex
const isAscii = (text: string) => /^[\x00-\x7f]*$/.test(text);

/** Any script's digits, dashes and commas as ASCII ones. The length stays the same. */
function toAscii(text: string): string {
	if (isAscii(text)) return text;
	return text
		.replace(/\p{Nd}/gu, (ch) => {
			const code = ch.codePointAt(0)!;
			if (code < 0x80) return ch;
			// Digits of a script are ten characters in a row.
			let zero = code;
			while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
			return String(code - zero).padEnd(ch.length, '\ufe0f');
		})
		.replace(/[\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-')
		.replace(/[،，]/g, ',')
		.replace(/＋/g, '+');
}

/** The start of a line with ASCII digits and dashes and without invisible marks, to recognise dates in. */
function plainStart(line: string): string {
	const start = line.slice(0, 90);
	return isAscii(start) ? start : toAscii([...start].filter((ch) => !UNSEEN.test(ch)).join(''));
}

/** What follows the first `count` visible characters. */
function rest(line: string, count: number): string {
	let i = 0;
	for (const ch of line) {
		if (!count && !UNSEEN.test(ch)) break;
		if (!UNSEEN.test(ch)) count -= ch.length;
		else if (!count) break;
		i += ch.length;
	}
	return line.slice(i);
}

const words = (list: string) => new Set(list.split(' '));
const AM = words('am a पूर्वाह्न मपू সকাল পূর্বাহ্ণ முற்பகல் ಪೂರ್ವಾಹ್ನ ਪੂਦੁ ጥዋት ص صباحا قظ 上午 凌晨 早上 清晨 午前 오전 sa öö πμ pg ก่อนเที่ยง de ap pd fm לפנהצ добеда прхоб dop');
const PM = words('pm p अपराह्न मउ বিকাল অপরাহ্ণ பிற்பகல் ಅಪರಾಹ್ನ ਬਾਦੁ ከሰዓት م مساء بظ 下午 中午 晚上 午後 오후 ch ös μμ ptg หลังเที่ยง du ip md em אחהצ слоб odp');

function halfOfDay(...tokens: (string | undefined)[]): 'am' | 'pm' | undefined {
	for (const token of tokens) {
		const word = token?.toLowerCase().replace(/[\s.·״"']/g, '');
		if (word && AM.has(word)) return 'am';
		if (word && PM.has(word)) return 'pm';
	}
	return undefined;
}

interface Entry {
	/** The date's numbers in the order they stand, and the character between them. */
	date: [number, number, number];
	padded: boolean;
	separator: string;
	/** A dot after the last number too, as in 23. 8. 12. */
	closed: boolean;
	/** Since midnight, in milliseconds. */
	time: number;
	half?: string;
	/** The line as it was, for dates that turn out not to be one. */
	line: string;
	/** What follows the date and time, and the lines after it. */
	body: string;
	more: string;
}

function readEntry(line: string, { pattern, timeFirst }: LineShape): Entry | null {
	const m = pattern.exec(plainStart(line));
	if (!m) return null;
	const [all, ...parts] = m;
	const [a, separator, b, c, closed, before, hour, minute, second, after] = timeFirst ? [...parts.slice(4), undefined, ...parts.slice(0, 4)] : parts;
	const half = halfOfDay(before, after);
	let h = Number(hour);
	if (half === 'pm' && h < 12) h += 12;
	if (half === 'am' && h === 12) h = 0;
	if (h > 24 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
	return {
		date: [Number(a), Number(b), Number(c)],
		padded: /^0/.test(a!) || /^0/.test(b!),
		separator: separator!,
		closed: !!closed,
		time: ((h % 24) * 3600 + Number(minute) * 60 + Number(second ?? 0)) * 1000,
		...(half ? { half: (after ?? before)! } : {}),
		line,
		body: rest(line, all.length),
		more: ''
	};
}

// ── Dates ──────────────────────────────────────────────────────────────────

const ORDERS: DateOrder[] = ['dmy', 'mdy', 'ymd'];
const DAY = 86_400_000;

function dayOf([a, b, c]: Entry['date'], order: DateOrder): number | null {
	const [y, m, d] = order === 'ymd' ? [a, b, c] : order === 'mdy' ? [c, a, b] : [c, b, a];
	const latest = new Date().getUTCFullYear() + 1;
	let year = y < 100 ? 2000 + y : y;
	// WhatsApp is younger than that.
	if (year >= 2000 && year < 2009) return null;
	// Thai phones count years from 543 BC.
	if (year > 2400) year -= 543;
	else if (year > latest && y < 100) year = 1957 + y;
	if (year < 1300 || year > latest) return null;
	const at = Date.UTC(year, m - 1, d);
	const date = new Date(at);
	return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? at : null;
}

/** 'IMG-20230812-WA0003.jpg' or '00000012-PHOTO-2023-08-12-21-41-05.jpg' → 12 August 2023. */
function dayInName(name: string): number | null {
	const m = /(?:^|\D)(20\d{2})-?(\d{2})-?(\d{2})(?:\D|$)/.exec(name);
	return m ? dayOf([Number(m[1]), Number(m[2]), Number(m[3])], 'ymd') : null;
}

/** Which way round the dates are: from what's possible, what's in order, file names, and habits, in that order. */
function dateOrder(entries: Entry[], locale: string): { order: DateOrder; unsure: boolean } {
	const facts = ORDERS.map((order) => {
		let [wrong, back, named] = [0, 0, 0];
		let [first, last, previous] = [Infinity, -Infinity, -Infinity];
		for (const entry of entries) {
			const day = dayOf(entry.date, order);
			if (day === null) {
				wrong++;
				continue;
			}
			// Chats are in order, give or take messages that arrived late.
			if (day < previous - DAY) back++;
			previous = day;
			first = Math.min(first, day);
			last = Math.max(last, day);
			const stamp = /\.\w{2,5}\b/.test(entry.body) ? dayInName(entry.body) : null;
			if (stamp !== null && Math.abs(stamp - day) <= DAY) named++;
		}
		return { order, wrong, back, named, span: last - first };
	});
	const keep = (list: typeof facts, by: (f: (typeof facts)[number]) => number) => {
		const least = Math.min(...list.map(by));
		return list.filter((f) => by(f) === least);
	};
	let left = keep(facts, (f) => f.wrong);
	left = keep(left, (f) => f.back);
	left = keep(left, (f) => -f.named);
	if (left.length === 1) return { order: left[0]!.order, unsure: false };
	// 1/2, 2/2, 3/2 are three days in a row rather than the second of three months.
	const [short, long] = [...left].sort((a, b) => a.span - b.span);
	if (long!.span > short!.span * 3 && long!.span > 20 * DAY) return { order: short!.order, unsure: true };
	const possible = (order: DateOrder) => left.some((f) => f.order === order);
	const { separator, padded, half, closed } = entries[0]!;
	const american = separator === '/' && ((!padded && /^[AP]M$/.test(half?.trim() ?? '')) || /-(US|PH)\b/i.test(locale));
	const guess: DateOrder = closed || !/^[./-]$/.test(separator) ? 'ymd' : american ? 'mdy' : 'dmy';
	return { order: possible(guess) ? guess : left[0]!.order, unsure: true };
}

// ── Messages ───────────────────────────────────────────────────────────────

/** “omitted” in the languages phones say it in. */
const LEFT_OUT = /omit|weggelassen|ausgeschlossen|absent|omis|ocult|omess|छोड़|वगळ|বাদ|અવગણ|தவிர்|మినహా|ಬಿಡಲಾ|ഒഴിവാ|ਛੱਡ|پوشیده|محذوف|пропущ|已忽略|略過|省略|생략/i;
const ATTACHED = /attach|adjunt|angehängt|joint|anex|allegat|संलग्न|अटैच|जोड़|সংযুক্ত|જોડ|இணைக்க|జోడిం|ಲಗತ್ತ|ചേർത്ത|ਨੱਥੀ|منسلک|مرفق|прикреп|附件|添付|첨부/i;
/** WhatsApp's own names: IMG-20230812-WA0001.jpg, 00000012-PHOTO-2023-08-12-21-41-05.jpg, 2017-08-12-PHOTO-00000012.jpg. */
const OWN_NAME = /-WA\d{4}\.\w+$|^\d{8}-[A-Z]+-\d{4}-\d{2}-\d{2}|^\d{4}-\d{2}-\d{2}-[A-Z]+-\d{8}\./;

function kindOf(name: string): MediaKind {
	const extension = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
	if (/STICKER|^STK-/.test(name) || extension === 'webp') return 'sticker';
	if (/^(jpe?g|png|heic|heif|gif)$/.test(extension)) return extension === 'gif' ? 'gif' : 'photo';
	if (/^(mp4|3gp|mov|m4v|mkv|webm|avi)$/.test(extension)) return /GIF/.test(name) ? 'gif' : 'video';
	if (/^PTT-/.test(name) || extension === 'opus') return 'voice';
	if (/^(m4a|mp3|aac|ogg|amr|wav)$/.test(extension)) return /AUDIO|^AUD-/.test(name) ? 'audio' : 'voice';
	return extension === 'vcf' ? 'contact' : 'document';
}

const NAMED_KINDS: [RegExp, MediaKind][] = [
	[/sticker/i, 'sticker'], [/gif/i, 'gif'], [/video|vídeo|vidéo|वीडियो/i, 'video'], [/audio|áudio|ऑडियो|voice/i, 'audio'],
	[/image|photo|imagen|imagem|immagine|bild|foto|चित्र|फ़ोटो|छवि/i, 'photo'], [/document|dokument|दस्तावेज़/i, 'document'], [/contact|kontakt|contacto|संपर्क/i, 'contact']
];

/**
 * Takes the mention of a file out of a message.
 * @param noted whether the phone added something itself: iPhones put a mark in front of their own words
 */
function readMedia(text: string, files: ReadonlySet<string>, noted: boolean): { media?: ChatMedia; text: string } {
	// iPhone: “<attached: 00000012-PHOTO-….jpg>”, with a caption or the document's title around it.
	const tag = /<[^<>:\n]{1,40}\s?:\s?([^<>\n]+\.\w{1,5})\s?>/.exec(text);
	if (tag && (files.has(tag[1]!) || OWN_NAME.test(tag[1]!) || ATTACHED.test(tag[0]))) {
		const left = `${text.slice(0, tag.index)}${text.slice(tag.index + tag[0].length)}`.trim();
		return { media: { kind: kindOf(tag[1]!), name: tag[1]! }, text: left };
	}
	// Android: “IMG-20230812-WA0001.jpg (file attached)”, with a caption on the next line. Old iPhones: “….jpg <attached>”.
	const line = /^([^\n]+?\.\w{1,5}) [(<]([^()<>\n]{3,60})[)>](?:\n|$)/.exec(text);
	if (line && (files.has(line[1]!) || OWN_NAME.test(line[1]!) || ATTACHED.test(line[2]!))) return { media: { kind: kindOf(line[1]!), name: line[1]! }, text: text.slice(line[0].length).trim() };
	// Exported without media.
	if (text.length <= 120 && !text.includes('\n') && LEFT_OUT.test(text) && (noted || /^<[^<>]+>$/.test(text))) {
		const kind = NAMED_KINDS.find(([word]) => word.test(text))?.[1] ?? 'media';
		// “Invoice.pdf • 2 pages document omitted”
		return { media: { kind }, text: /^(.+\S) document omitted$/i.exec(text)?.[1] ?? '' };
	}
	return { text };
}

/** iPhones mark notices and put a name in front; these are the ones about something that person sent or did. */
const SENT = /^(this message was deleted|you deleted|poll|location|missed|silenced|(voice|video) call)|(^|: )https?:/i;
const DELETED = /delet|gelöscht|elimin|supprim|apagad|apagou|verwijder|usunię|usunął|raderat|slettet|डिलीट|हटा|हटव|মুছ|நீக்க|తొలగిం|ಅಳಿಸ|dihapus|menghapus|silindi|sildi|удален|удалил|διαγρ|thu hồi|xóa|xoá|حذف|削除|删除|刪除|삭제/i;
const MESSAGE = /mess?[ae]g|nachricht|mensaj|mensagem|bericht|wiadomo|meddeland|melding|मैसेज|संदेश|মেসেজ|বার্তা|செய்தி|సందేశ|ಸಂದೇಶ|pesan|mesaj|сообщени|μήνυμα|tin nhắn|رسالة|پیام|پیغام|میسج|メッセージ|消息|訊息|메시지/i;
/** A notice names whoever did something. A deleted message doesn't. */
const isSent = (text: string, name: string) =>
	SENT.test(text) || (text.length <= 80 && DELETED.test(text) && MESSAGE.test(text) && !text.includes(name));

/** Where a note such as “<This message was edited>” starts at the end of a message, or 0. */
function editNote(body: string): number {
	const text = body.trimEnd();
	const at = text.endsWith('>') ? text.lastIndexOf('<') : -1;
	if (at < 1) return 0;
	const note = unmarked(text.slice(at + 1, -1));
	if (note.length < 6 || note.length > 60 || /[:\n]/.test(note) || ATTACHED.test(note)) return 0;
	return text[at - 1] === '\u200e' || /(^|\s)(di)?edit/i.test(note) ? at : 0;
}

/** @throws ToolError when there's no chat in the text. */
export function readChat(text: string, { order: wanted, files = [], locale = '' }: ReadOptions = {}): Chat {
	const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
	const sample = lines.slice(0, 400);
	const count = (shape: LineShape) => sample.filter((l) => readEntry(l, shape)).length;
	const shape = SHAPES.reduce((best, other) => (count(other) > count(best) ? other : best));

	const entries: Entry[] = [];
	for (const line of lines) {
		const entry = readEntry(line, shape);
		if (entry) entries.push(entry);
		else if (entries.length) entries.at(-1)!.more += `\n${line}`;
	}
	if (!entries.length) throw new ToolError('No WhatsApp messages found in this file.', 'In WhatsApp, open the chat and choose Export chat. Then add the .txt or .zip file it makes.');
	const found = dateOrder(entries, locale);
	const order = wanted ?? found.order;

	interface Draft {
		at: number;
		name?: string;
		body: string;
	}
	const drafts: Draft[] = [];
	const names = new Map<string, number>();
	for (const entry of entries) {
		const day = dayOf(entry.date, order);
		if (day === null) {
			// It only looked like a date: part of the message before.
			if (drafts.length) drafts.at(-1)!.body += `\n${entry.line}${entry.more}`;
			continue;
		}
		const m = /^(.{1,120}?):(?=[\s\u200e\u200f]|$)/.exec(entry.body);
		const name = m ? unmarked(m[1]!).replace(/^~\s*/, '').trim() : '';
		const draft: Draft = { at: day + entry.time, body: (m && name ? entry.body.slice(m[0].length).replace(/^\s/, '') : entry.body) + entry.more };
		if (name) {
			draft.name = name;
			names.set(name, (names.get(name) ?? 0) + 1);
		}
		drafts.push(draft);
	}
	if (!drafts.length) throw new ToolError('These dates don’t fit that order.', 'Choose another date order.');

	const known = new Set(files);
	const senders = new Map<string, { name: string; count: number }>();
	const messages = drafts.map(({ at, name, body }): ChatMessage => {
		// “Meera changed the subject to “Goa: day 1”” has a colon too, but nobody of that name.
		const quoted = !!name && names.get(name) === 1 && /["“”«»„]/.test(name);
		const marked = shape.iphone && body.startsWith('\u200e');
		const note = editNote(body);
		const edited = note > 0;
		const bare = unmarked(edited ? body.slice(0, note) : body).trimEnd();
		const { media, text: words } = readMedia(bare, known, body.includes('\u200e'));
		if (!name || quoted || (marked && !media && !isSent(bare, name))) return { at, text: quoted ? unmarked(`${name}: ${body}`) : words };
		const sender = senders.get(name) ?? { name, count: 0 };
		sender.count++;
		senders.set(name, sender);
		return { at, sender: name, text: words, ...(media ? { media } : {}), ...(edited ? { edited } : {}) };
	});
	return { messages, senders: [...senders.values()], order, unsure: !wanted && found.unsure };
}

// ── What to show ───────────────────────────────────────────────────────────

/** The person or group in 'WhatsApp Chat with Meera.txt' or 'WhatsApp Chat - Goa trip.zip'. */
export function chatName(file: string): string {
	const name = unmarked(file).replace(/\.(txt|zip)$/i, '').replace(/ ?\(\d+\)$/, '').trim();
	const m = /^(?:WhatsApp[ -]Chat(?: with| mit)?|Chat (?:de )?WhatsApp con|Conversa do WhatsApp com|Discussion WhatsApp avec|Obrolan WhatsApp dengan)(?:\s*[-–]\s*|\s+)(.+)$/i.exec(name);
	const found = m?.[1]!.trim() ?? name;
	return /^_?chat$/i.test(found) ? '' : found;
}

/** Who exported a chat between two people: the one the file isn't named after. */
export function ownName(chat: Chat, file: string): string | undefined {
	const you = chat.senders.find((s) => /^(you|आप)$/i.test(s.name));
	if (you || chat.senders.length !== 2) return you?.name;
	const other = chatName(file).toLowerCase();
	const [a, b] = [chat.senders[0]!, chat.senders[1]!];
	const named = (name: string) => !!other && (other === name.toLowerCase() || (name.length > 2 && other.includes(name.toLowerCase())));
	return named(a.name) === named(b.name) ? undefined : named(a.name) ? b.name : a.name;
}

const digitsOf = (text: string) => toAscii(text).replace(/\D/g, '');
export const isPhone = (name: string) => /^\+?[\d\s().-]+$/.test(toAscii(name)) && digitsOf(name).length >= 7;

/** What can stand between two digits of a number: not a new line, but also what makes a digit an emoji. */
const GAP = '(?:[^\\S\\r\\n]|[().\\-\\ufe0f\\u20e3]){0,3}';
const NUMBER = new RegExp(`(?<!\\d)(?:\\+\\s?)?\\(?\\+?\\d(?:${GAP}\\d){6,}[\\ufe0f\\u20e3]*`, 'g');
const YEAR = '(?:19|20)\\d\\d';
const [DAYS, MONTHS] = ['(?:0?[1-9]|[12]\\d|3[01])', '(?:0?[1-9]|1[0-2])'];
const DATED = `(?:${YEAR}([-.])${MONTHS}\\1${DAYS}|${DAYS}([-.])${MONTHS}\\2${YEAR}|${MONTHS}([-.])${DAYS}\\3${YEAR})(?:\\s\\d{1,2}(?:\\.\\d\\d)?)?`;
const DATES = new RegExp(`^${DATED}(?:\\s?-?\\s?${DATED.replace(/\\([123])/g, (_, n: string) => `\\${Number(n) + 3}`)})?$`);
const MONEY = /(?:[₹$€£¥]|\b(?:rs|inr|usd|eur|gbp|aed)\b)\.?\s?$/i;

/** Where numbers someone could be called on stand in a text. Rather one too many: only dates and prices are left out. */
function phonesIn(text: string): { start: number; end: number }[] {
	const found: { start: number; end: number }[] = [];
	const plain = toAscii(text);
	for (const { 0: match, index } of plain.matchAll(NUMBER)) {
		// A bracket around the whole number stays.
		const number = match.includes(')') ? match : match.replace('(', '');
		const end = index + match.length;
		const start = end - number.length;
		const [before, after] = [plain.slice(Math.max(0, start - 6), start), plain.slice(end, end + 5)];
		// “10:30 2023-08-13” matches from the minutes on.
		if (DATES.test(/[:.]$/.test(before) ? number.replace(/^\d\d\s/, '') : number)) continue;
		if (MONEY.test(before) && /^\d{7,9}(?:\.\d{1,2})?$/.test(number)) continue;
		// IMG-20230812-WA0003.jpg
		if (/[A-Z]{3}-$/.test(before) && /^-WA\d/.test(after)) continue;
		found.push({ start, end });
	}
	return found;
}

/**
 * The chat without phone numbers: people known only by a number become “Person 1” and so on, also where they're
 * mentioned, and other numbers in the text are taken out. `clean` does the same for names of chats and files.
 */
export function withoutPhones(chat: Chat, person: (number: number) => string, removed: string): { chat: Chat; clean: (text: string) => string } {
	const people = new Map<string, string>();
	for (const { name } of chat.senders) if (isPhone(name)) people.set(digitsOf(name), person(people.size + 1));
	const clean = (text: string) => {
		// Mentions and notices write the same number with and without spaces.
		let out = '';
		let at = 0;
		for (const { start, end } of phonesIn(text)) {
			const from = text[start - 1] === '@' ? start - 1 : start;
			out += text.slice(at, from) + (people.get(digitsOf(text.slice(start, end))) ?? removed);
			at = end;
		}
		return out + text.slice(at);
	};
	const messages = chat.messages.map((m) => ({ ...m, ...(m.sender ? { sender: clean(m.sender) } : {}), text: clean(m.text) }));
	return { chat: { ...chat, messages, senders: chat.senders.map((s) => ({ ...s, name: clean(s.name) })) }, clean };
}

/** Messages from the start of one day to the end of another ('2023-08-12'), either open. */
export function between(messages: ChatMessage[], from: string, to: string): ChatMessage[] {
	const start = from ? Date.parse(`${from}T00:00:00Z`) : -Infinity;
	const end = to ? Date.parse(`${to}T00:00:00Z`) + DAY : Infinity;
	return messages.filter((m) => m.at >= start && m.at < end);
}
