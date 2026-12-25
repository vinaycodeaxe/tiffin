/** Email files: .eml (with postal-mime) and Outlook's .msg, as one kind of message. The HTML is never cleaned here. */
import { extFromMime, extOf, mimeFromName, phrase, ToolError, type TFile } from '@tiffin/core';
import { readCompound, type CfbEntry } from './cfb';
import { portableName } from './names';
import { codePage, localeCharset, readRtf, unpackRtf } from './rtf-body';

/** Reads .eml files. Outlook's .msg does without it. */
export const loadPostalMime = () => import('postal-mime');
export const MAX_EMAIL_BYTES = 100 * 1024 * 1024;

export interface Person {
	name: string;
	address: string;
}

export interface EmailAttachment {
	/** Safe to save under: no folders, control or direction-changing characters. */
	name: string;
	type: string;
	blob: Blob;
	/** Its Content-ID, which pictures in the body refer to. */
	cid: string;
	/** Shown in the body, so not listed as a file someone attached. */
	inline: boolean;
	/** Another email, which can be opened here too. */
	message: boolean;
	/** A type that can run code when opened. */
	runs: boolean;
}

export interface EmailMessage {
	format: 'eml' | 'msg';
	subject: string;
	from: Person[];
	to: Person[];
	cc: Person[];
	bcc: Person[];
	replyTo: Person[];
	/** ISO, or as written when it isn't a date. Empty when missing. */
	date: string;
	text: string;
	/** As it arrived: untrusted. Clean it before it goes anywhere near a page. */
	unsafeHtml: string;
	attachments: EmailAttachment[];
	headers: { name: string; value: string }[];
	/** Why the body or the files may not be there. */
	sealed?: 'encrypted' | 'signed' | 'winmail';
}

const RUNS = new Set(
	('exe com scr pif bat cmd msi msp mst ps1 psm1 vbs vbe js jse mjs wsf wsh wsc hta cpl jar lnk url reg dll sys inf gadget app dmg pkg command sh bash csh zsh run bin deb rpm apk ipa appx msix ' +
		'iso img vhd vhdx docm dotm xlsm xltm xlam xll pptm potm ppam ppsm sldm one chm html htm shtml xhtml mht svg swf scpt workflow terminal py rb pl php').split(' ')
);

/** The mail app decides what an attachment is called. Bidi marks can make "exe" look like "pdf". */
export function attachmentName(raw: string | null | undefined, type: string, index: number): string {
	const leaf = (raw ?? '').split(/[\\/]/).at(-1)!.replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
	const extension = extFromMime(type);
	const name = portableName(leaf.trim() || `attachment-${index + 1}${extension === 'bin' ? '' : `.${extension}`}`).replace(/^\.+/, '_');
	if (name.length <= 120) return name;
	const ext = extOf(name);
	return `${name.slice(0, 110)}${ext && ext.length < 9 ? `.${ext}` : ''}`;
}

function attachment(raw: { name?: string | null; type: string; blob: Blob; cid?: string; inline?: boolean }, index: number): EmailAttachment {
	const type = raw.type && raw.type !== 'application/octet-stream' ? raw.type.toLowerCase() : mimeFromName(raw.name ?? '');
	const name = attachmentName(raw.name, type, index);
	const ext = extOf(name);
	const message = type === 'message/rfc822' || type === 'application/vnd.ms-outlook' || ext === 'eml' || ext === 'msg';
	return {
		name: message && !ext ? `${name}.eml` : name,
		type,
		blob: raw.blob.type === type ? raw.blob : new Blob([raw.blob], { type }),
		cid: (raw.cid ?? '').trim().replace(/^<|>$/g, ''),
		inline: !!raw.inline,
		message,
		runs: RUNS.has(ext) && !message
	};
}

/** Pictures the body shows aren't files someone attached, unless the body never mentions them. */
function markInline(message: EmailMessage): EmailMessage {
	const shown = new Set([...message.unsafeHtml.matchAll(/cid:([^"'\s>)]+)/gi)].map((m) => {
		try {
			return decodeURIComponent(m[1]!).toLowerCase();
		} catch {
			return m[1]!.toLowerCase();
		}
	}));
	for (const file of message.attachments) file.inline = !!file.cid && shown.has(file.cid.toLowerCase());
	const names = new Map<string, number>();
	for (const file of message.attachments) {
		const n = (names.get(file.name.toLowerCase()) ?? 0) + 1;
		names.set(file.name.toLowerCase(), n);
		if (n === 1) continue;
		const ext = extOf(file.name);
		file.name = `${ext ? file.name.slice(0, -ext.length - 1) : file.name} (${n})${ext ? `.${ext}` : ''}`;
	}
	return message;
}

function sealedBy(attachments: readonly EmailAttachment[], empty: boolean): EmailMessage['sealed'] {
	const types = attachments.map((file) => file.type);
	if (empty && (types.some((type) => /pkcs7-mime/.test(type)) || attachments.some((f) => /^smime\.p7m$/i.test(f.name)) || types.includes('application/pgp-encrypted'))) return 'encrypted';
	if (attachments.some((f) => /^winmail\.dat$/i.test(f.name) || f.type === 'application/ms-tnef')) return 'winmail';
	if (types.some((type) => /pkcs7-signature|pgp-signature/.test(type))) return 'signed';
	return undefined;
}

type ParsedAddress = { name: string; address?: string; group?: { name: string; address: string }[] };
const people = (list: ParsedAddress[] | undefined): Person[] =>
	(list ?? []).flatMap((entry) => (entry.group ? entry.group.map((member) => ({ name: member.name, address: member.address })) : [{ name: entry.name, address: entry.address ?? '' }]))
		.filter((person) => person.name || person.address);

const isoDate = (text: string | undefined) => {
	const time = Date.parse(text ?? '');
	return Number.isNaN(time) ? (text ?? '').trim() : new Date(time).toISOString();
};

async function parseEml(bytes: Uint8Array): Promise<EmailMessage> {
	const { default: PostalMime } = await loadPostalMime();
	// Forwarded emails stay whole, as files that can be opened, instead of being mixed into this one's text.
	const mail = await PostalMime.parse(bytes, { forceRfc822Attachments: true, maxNestingDepth: 100, maxPartCount: 5000 });
	const attachments = mail.attachments.map((part, i) => {
		const type = part.mimeType.split(';')[0]!.trim();
		return attachment({ name: part.filename, type, blob: new Blob([part.content as BlobPart], { type }), cid: part.contentId }, i);
	});
	for (const [i, file] of attachments.entries())
		if (file.type === 'message/rfc822' && !mail.attachments[i]!.filename) {
			const subject = /^subject:[ \t]*(.+(?:\r?\n[ \t].+)*)/im.exec(await file.blob.slice(0, 65_536).text())?.[1];
			const { decodeWords } = await loadPostalMime();
			file.name = attachmentName(`${subject ? decodeWords(subject.replace(/\r?\n[ \t]/g, ' ')).slice(0, 80) : `message-${i + 1}`}.eml`, file.type, i);
		}
	return {
		format: 'eml',
		subject: mail.subject ?? '',
		from: people(mail.from && [mail.from]),
		to: people(mail.to),
		cc: people(mail.cc),
		bcc: people(mail.bcc),
		replyTo: people(mail.replyTo),
		date: isoDate(mail.date),
		text: mail.text ?? '',
		unsafeHtml: mail.html ?? '',
		attachments,
		headers: mail.headers.map(({ originalKey, value }) => ({ name: originalKey, value })),
		sealed: sealedBy(attachments, !mail.text?.trim() && !mail.html?.trim())
	};
}

/** A message, recipient or attachment in a .msg: fixed values in one stream, everything else in streams of its own. */
class Properties {
	private readonly fixed = new Map<number, DataView>();
	private readonly streams = new Map<string, CfbEntry>();

	constructor(
		readonly folder: CfbEntry,
		header: number,
		private readonly inherited?: string
	) {
		for (const child of folder.children) this.streams.set(child.name.toUpperCase(), child);
		const table = this.streams.get('__PROPERTIES_VERSION1.0')?.read?.();
		if (!table) return;
		const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
		for (let at = header; at + 16 <= table.length; at += 16) this.fixed.set(view.getUint32(at, true), new DataView(table.buffer, table.byteOffset + at + 8, 8));
	}

	entry(id: number, type: number): CfbEntry | undefined {
		return this.streams.get(`__SUBSTG1.0_${id.toString(16).padStart(4, '0')}${type.toString(16).padStart(4, '0')}`.toUpperCase());
	}
	number(id: number): number | undefined {
		return this.fixed.get(((id << 16) | 3) >>> 0)?.getInt32(0, true);
	}
	/** Times are counted in tenths of a microsecond from 1601. */
	time(id: number): string {
		const value = this.fixed.get(((id << 16) | 0x40) >>> 0)?.getBigUint64(0, true);
		const ms = value ? Number(value / 10_000n) - 11_644_473_600_000 : NaN;
		return Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : '';
	}
	/** Of text that isn't Unicode: the sender's Windows code page, which old messages only hint at with a language. */
	get charset(): string {
		const page = this.number(0x3ffd);
		const language = this.number(0x3ff1);
		return page !== undefined ? codePage(page) : language !== undefined ? localeCharset(language) : (this.inherited ?? 'windows-1252');
	}
	bytes(id: number): Uint8Array | undefined {
		return this.entry(id, 0x0102)?.read?.();
	}
	text(...ids: number[]): string {
		for (const id of ids) {
			const wide = this.entry(id, 0x001f)?.read?.();
			const narrow = wide ? undefined : this.entry(id, 0x001e)?.read?.();
			const value = wide ? new TextDecoder('utf-16le').decode(wide) : narrow ? new TextDecoder(this.charset).decode(narrow) : '';
			const text = value.replace(/\0+$/, '');
			if (text) return text;
		}
		return '';
	}
}

/** Outlook puts quotes around a name that is really an address. */
const plainName = (name: string, address: string) => {
	const text = name.trim().replace(/^'(.*)'$/, '$1');
	return text.toLowerCase() === address.toLowerCase() ? '' : text;
};

/** Inside a company, addresses can be directory paths like /O=EXAMPLE/CN=ASHA, which help nobody. */
const smtp = (...addresses: string[]) => addresses.find((address) => address.includes('@')) ?? '';

function msgBody(message: Properties): { text: string; html: string } {
	const text = message.text(0x1000);
	const stored = message.bytes(0x1013);
	if (stored?.length) {
		const page = message.number(0x3fde);
		const declared = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(stored.subarray(0, 2048)))?.[1];
		let charset = page === undefined ? (declared ?? message.charset) : codePage(page);
		try {
			new TextDecoder(charset);
		} catch {
			charset = 'windows-1252';
		}
		return { text, html: new TextDecoder(charset).decode(stored).replace(/\0+$/, '') };
	}
	const html = message.text(0x1013);
	if (html) return { text, html };
	const packed = message.bytes(0x1009);
	const rtf = packed && unpackRtf(packed);
	const body = rtf ? readRtf(rtf) : null;
	return { text: text || (body?.text ?? ''), html: body?.html ?? '' };
}

async function parseMsg(folder: CfbEntry, header = 32, depth = 0, charset?: string): Promise<EmailMessage> {
	const message = new Properties(folder, header, charset);
	const children = (prefix: string) => folder.children.filter((child) => child.name.toLowerCase().startsWith(prefix)).sort((a, b) => (a.name < b.name ? -1 : 1));
	const { text, html } = msgBody(message);
	const recipients = children('__recip_version1.0_').map((entry) => {
		const person = new Properties(entry, 8, message.charset);
		return { type: person.number(0x0c15) ?? 1, name: person.text(0x3001, 0x5ff6), address: smtp(person.text(0x39fe), person.text(0x3003)) };
	});
	const of = (type: number) => recipients.filter((r) => r.type === type).map(({ name, address }) => ({ name: plainName(name, address), address }));

	const transport = message.text(0x007d);
	const { default: PostalMime } = await loadPostalMime();
	const mail = transport ? await PostalMime.parse(`${transport.replace(/^Microsoft Mail Internet Headers.*\r?\n/i, '').trimEnd()}\r\n\r\n`).catch(() => undefined) : undefined;

	const attachments: EmailAttachment[] = [];
	for (const [i, entry] of children('__attach_version1.0_').entries()) {
		const file = new Properties(entry, 8, message.charset);
		const inner = file.entry(0x3701, 0x000d);
		const name = file.text(0x3707, 0x3704, 0x3001);
		if (inner && file.number(0x3705) !== 6) {
			if (depth > 9) continue;
			const nested = await parseMsg(inner, 24, depth + 1, message.charset);
			attachments.push(attachment({ name: `${(nested.subject || name || `message-${i + 1}`).slice(0, 80)}.eml`, type: 'message/rfc822', blob: await toEml(nested) }, i));
			continue;
		}
		const data = file.bytes(0x3701);
		// Links to files on a network drive, and embedded Office objects, have nothing that can be saved.
		if (!data) continue;
		attachments.push(attachment({ name, type: file.text(0x370e), blob: new Blob([data as BlobPart]), cid: file.text(0x3712) }, i));
	}

	const sender = { name: message.text(0x0c1a, 0x0042), address: smtp(message.text(0x5d01), message.text(0x0c1f), message.text(0x5d02), message.text(0x0065)) };
	const from = sender.address ? [{ name: plainName(sender.name, sender.address), address: sender.address }] : people(mail?.from && [mail.from]);
	const names = (id: number): Person[] => message.text(id).split(';').map((name) => name.trim()).filter(Boolean).map((name) => ({ name, address: '' }));
	const result: EmailMessage = {
		format: 'msg',
		subject: message.text(0x0037, 0x0070),
		from: from.length ? from : sender.name ? [sender] : [],
		to: recipients.length ? of(1) : names(0x0e04),
		cc: recipients.length ? of(2) : names(0x0e03),
		bcc: recipients.length ? of(3) : names(0x0e02),
		replyTo: people(mail?.replyTo),
		date: message.time(0x0039) || isoDate(mail?.date) || message.time(0x0e06),
		text,
		unsafeHtml: html,
		attachments,
		headers: (mail?.headers ?? []).map(({ originalKey, value }) => ({ name: originalKey, value })),
		sealed: /^IPM\.Note\.SMIME$/i.test(message.text(0x001a)) ? 'encrypted' : sealedBy(attachments, !text.trim() && !html.trim())
	};
	return markInline(result);
}

export async function readEmail(file: TFile): Promise<EmailMessage> {
	const { name, blob } = file;
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	if (blob.size > MAX_EMAIL_BYTES) throw new ToolError(phrase('“{name}” is larger than {count} MB, the most this device can open here.', { name, count: MAX_EMAIL_BYTES / 1048576 }));
	let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
	const other = () => new ToolError(phrase('“{name}” isn’t an email file.', { name }), 'Choose a message saved as .eml or .msg.');
	if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
		const root = readCompound(bytes);
		if (!root.children.some((child) => child.name.toLowerCase() === '__properties_version1.0')) throw other();
		return parseMsg(root);
	}
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8192));
	// Apple Mail's .emlx: the message's length on a line of its own, the message, then notes for the app.
	const length = /^(\d{1,10})[ \t]*\r?\n/.exec(head);
	if (length && Number(length[1]) <= bytes.length) bytes = bytes.subarray(length[0].length, length[0].length + Number(length[1]));
	const start = head.slice(length?.[0].length ?? 0).replace(/^ï»¿/, '').replace(/^>?From .*\r?\n/, '').trimStart();
	if (head.includes('\0') || !/^[!-9;-~]+[ \t]*:/.test(start) || !/^(?:from|to|subject|date|received|message-id|mime-version|content-type|return-path|delivered-to|sender|x-[\w-]+)[ \t]*:/im.test(start)) throw other();
	try {
		return markInline(await parseEml(bytes));
	} catch (error) {
		if (error instanceof ToolError) throw error;
		throw new ToolError(phrase('“{name}” is too complex to open safely.', { name }), (error as Error).message);
	}
}

const base64Lines = (bytes: Uint8Array): string => {
	const lines: string[] = [];
	for (let i = 0; i < bytes.length; i += 57) lines.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 57))));
	return lines.join('\r\n');
};

/** A header value that any mail app can read: plain when it's plain, else encoded in pieces of whole characters. */
export function encodeHeader(text: string): string {
	const clean = text.replace(/[\r\n]+/g, ' ');
	if (/^[\x20-\x7e]*$/.test(clean) && !clean.includes('=?')) return clean;
	const words: string[] = [];
	let piece = '';
	const encoder = new TextEncoder();
	for (const ch of clean) {
		if (encoder.encode(piece + ch).length > 42) {
			words.push(piece);
			piece = '';
		}
		piece += ch;
	}
	if (piece) words.push(piece);
	return words.map((word) => `=?utf-8?B?${btoa(String.fromCharCode(...encoder.encode(word)))}?=`).join('\r\n ');
}

const encodePerson = ({ name, address }: Person) => {
	const plain = /^[\x20-\x7e]*$/.test(name);
	const shown = !name ? '' : plain ? `"${name.replace(/["\\]/g, '\\$&')}"` : encodeHeader(name);
	return address ? (shown ? `${shown} <${address.replace(/[<>\s]/g, '')}>` : address.replace(/[<>\s]/g, '')) : `${shown || '""'} <>`;
};

/** The message as an .eml file, which every mail app opens. */
export async function toEml(message: EmailMessage): Promise<Blob> {
	const encoder = new TextEncoder();
	const parts: BlobPart[] = [];
	const line = (text = '') => parts.push(`${text}\r\n`);
	const addresses = (name: string, list: Person[]) => list.length && line(`${name}: ${list.map(encodePerson).join(',\r\n ')}`);
	const marks = ['mixed', 'related', 'alternative'].map((kind) => `=_tiffin_${kind}_${crypto.randomUUID()}`);
	const [mixed, related, alternative] = marks as [string, string, string];

	addresses('From', message.from);
	addresses('To', message.to);
	addresses('Cc', message.cc);
	addresses('Bcc', message.bcc);
	addresses('Reply-To', message.replyTo);
	line(`Subject: ${encodeHeader(message.subject)}`);
	const time = Date.parse(message.date);
	if (!Number.isNaN(time)) line(`Date: ${new Date(time).toUTCString().replace('GMT', '+0000')}`);
	const id = message.headers.find((header) => /^message-id$/i.test(header.name))?.value.trim();
	if (id && /^<[^<>\s]+>$/.test(id)) line(`Message-ID: ${id}`);
	line('MIME-Version: 1.0');
	line(`Content-Type: multipart/mixed; boundary="${mixed}"`);
	line();

	const body = (type: string, text: string) => {
		line(`Content-Type: ${type}; charset=utf-8`);
		line('Content-Transfer-Encoding: base64');
		line();
		line(base64Lines(encoder.encode(text)));
	};
	const file = async (item: EmailAttachment) => {
		// Given both spellings of a file name, some mail apps take the one without its letters.
		const name = /^[\x20-\x7e]*$/.test(item.name) ? `filename="${item.name.replace(/["\\]/g, '_')}"` : `filename*=utf-8''${encodeURIComponent(item.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
		line(`Content-Type: ${/^[\w.+-]+\/[\w.+-]+$/.test(item.type) ? item.type : 'application/octet-stream'}`);
		line(`Content-Disposition: ${item.inline ? 'inline' : 'attachment'};\r\n ${name}`);
		if (item.cid) line(`Content-ID: <${item.cid.replace(/[<>\s]/g, '')}>`);
		// Messages must not be encoded (RFC 2046), and are already lines of text.
		if (item.type === 'message/rfc822') {
			line();
			parts.push(item.blob);
			line();
			return;
		}
		line('Content-Transfer-Encoding: base64');
		line();
		line(base64Lines(new Uint8Array(await item.blob.arrayBuffer())));
	};

	line(`--${mixed}`);
	line(`Content-Type: multipart/related; boundary="${related}"`);
	line();
	line(`--${related}`);
	line(`Content-Type: multipart/alternative; boundary="${alternative}"`);
	line();
	line(`--${alternative}`);
	body('text/plain', message.text);
	if (message.unsafeHtml) {
		line(`--${alternative}`);
		body('text/html', message.unsafeHtml);
	}
	line(`--${alternative}--`);
	for (const item of message.attachments.filter((a) => a.inline)) {
		line(`--${related}`);
		await file(item);
	}
	line(`--${related}--`);
	for (const item of message.attachments.filter((a) => !a.inline)) {
		line(`--${mixed}`);
		await file(item);
	}
	line(`--${mixed}--`);
	return new Blob(parts, { type: 'message/rfc822' });
}
