/** Email files: .eml (with postal-mime) and Outlook's .msg, as one kind of message. The HTML is never cleaned here. */
import { extFromMime, extOf, mimeFromName, phrase, ToolError, type TFile } from '@tiffin/core';
import { readCompound, type CfbEntry } from './cfb';
import { missingText, straight } from './email-text';
import { renamePlan } from './file-set';
import { fileTitle, portableName } from './names';
import { codePage, localeCharset, readRtf, unpackRtf } from './rtf-body';
import { explained } from './util';
import { graphemes } from './wrap';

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
	/** A picture in the body, so not listed as a file someone attached. The page corrects it to what it really shows. */
	inline: boolean;
	/** Another email, which can be opened here too. */
	message: boolean;
	/** A type that can run code when opened. */
	runs: boolean;
}

export interface EmailMessage {
	format: 'eml' | 'msg';
	subject: string;
	/** Who wrote it. */
	from: Person[];
	/** The account that sent it, when that isn't the author's: a mailing list, or someone sending for them. */
	sender: Person[];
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
	/** Attachments this file doesn't have, or that can't be read. A linked one has the address where it's kept. */
	missing: { name: string; address: string }[];
	headers: { name: string; value: string }[];
	/** Why the body or the files may not be there. "wrapped" is a message inside its own signature: readable without a key. */
	sealed?: 'encrypted' | 'wrapped' | 'signed' | 'winmail';
}

const RUNS = new Set(
	('exe com scr pif bat cmd msi msp mst msc ps1 psm1 vbs vbe js jse mjs wsf wsh wsc hta cpl jar jnlp lnk url rdp reg dll sys inf gadget app dmg pkg command sh bash csh zsh run bin deb rpm apk ipa appx msix ' +
		'iso img vhd vhdx doc dot docm dotm xls xlt xla xlsb xlsm xltm xlam xll ppt pot pps ppa pptm potm ppam ppsm sldm mdb accdb one chm html htm shtml xhtml mht mhtml svg swf scpt workflow terminal py rb pl php').split(' ')
);

/** Whether a file can run code when it's opened, going by the end of its name. */
export const canRun = (name: string): boolean => RUNS.has(extOf(name));

/** The mail app decides what an attachment is called. Bidi marks can make "exe" look like "pdf". */
export function attachmentName(raw: string | null | undefined, type: string, index: number): string {
	const leaf = (raw ?? '').split(/[\\/]/).at(-1)!.replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
	const extension = extFromMime(type);
	const name = portableName(leaf.trim() || `attachment-${index + 1}${extension === 'bin' ? '' : `.${extension}`}`).replace(/^\.+/, '_');
	if (name.length <= 120) return name;
	const ext = extOf(name);
	// Cut between letters: half of one can't be written in a file name.
	const short = graphemes(name.slice(0, 111)).slice(0, -1).join('') || 'file';
	return `${short}${ext && ext.length < 9 ? `.${ext}` : ''}`;
}

function attachment(raw: { name?: string | null; type: string; blob: Blob; cid?: string; inline?: boolean }, index: number): EmailAttachment {
	const declared = raw.type && raw.type !== 'application/octet-stream' ? raw.type.toLowerCase() : mimeFromName(raw.name ?? '');
	const type = declared.replace(/^image\/(?:jpg|pjpeg)$/, 'image/jpeg');
	const name = attachmentName(raw.name, type, index);
	const ext = extOf(name);
	const message = /^(?:message\/rfc822|multipart\/signed|application\/vnd\.ms-outlook)$/.test(type) || ext === 'eml' || ext === 'msg';
	return {
		name: message && !ext ? `${name}.eml` : name,
		type,
		blob: raw.blob.type === type ? raw.blob : new Blob([raw.blob], { type }),
		cid: (raw.cid ?? '').trim().replace(/^<|>$/g, ''),
		inline: !!raw.inline,
		message,
		runs: canRun(name) && !message
	};
}

/** Pictures the body shows aren't files someone attached. Anything else it mentions is. */
function markInline(message: EmailMessage): EmailMessage {
	const shown = new Set([...message.unsafeHtml.matchAll(/cid:([^"'\s>)]+)/gi)].map((m) => {
		try {
			return decodeURIComponent(m[1]!).toLowerCase();
		} catch {
			return m[1]!.toLowerCase();
		}
	}));
	for (const file of message.attachments) file.inline = !!file.cid && file.type.startsWith('image/') && shown.has(file.cid.toLowerCase());
	const names = renamePlan(message.attachments, { prefix: '', suffix: '', find: '', replacement: '', numbering: 'none' });
	for (const [i, file] of message.attachments.entries()) file.name = names[i]!.name;
	return message;
}

/** What S/MIME calls data that is signed but not encrypted, as the start of the file spells it (1.2.840.113549.1.7.2). */
const SIGNED_DATA = '06,09,2a,86,48,86,f7,0d,01,07,02';

async function sealedBy(attachments: readonly EmailAttachment[], empty: boolean): Promise<EmailMessage['sealed']> {
	const types = attachments.map((file) => file.type);
	const packed = attachments.find((file) => /pkcs7-mime/.test(file.type) || /^smime\.p7m$/i.test(file.name));
	if (empty && packed) {
		const start = new Uint8Array(await packed.blob.slice(0, 1024).arrayBuffer());
		// Outlook gives the same name to a signed message that anyone can read.
		const readable = /^content-type:[ \t]*multipart\/signed/im.test(new TextDecoder('latin1').decode(start));
		return readable || Array.from(start.subarray(0, 32), (byte) => byte.toString(16).padStart(2, '0')).join().includes(SIGNED_DATA) ? 'wrapped' : 'encrypted';
	}
	if (empty && types.includes('application/pgp-encrypted')) return 'encrypted';
	if (attachments.some((f) => /^winmail\.dat$/i.test(f.name) || f.type === 'application/ms-tnef')) return 'winmail';
	if (types.some((type) => /pkcs7-signature|pgp-signature/.test(type))) return 'signed';
	return undefined;
}

type ParsedAddress = { name: string; address?: string; group?: { name: string; address: string }[] };
const people = (list: ParsedAddress[] | undefined): Person[] =>
	(list ?? []).flatMap((entry) => (entry.group ? entry.group.map((member) => ({ name: member.name, address: member.address })) : [{ name: entry.name, address: entry.address ?? '' }]))
		.filter((person) => person.name || person.address);

/** The sending account, unless it's one of these people. */
function sentBy(account: Person | undefined, others: readonly Person[]): Person[] {
	if (!account?.name && !account?.address) return [];
	const same = (other: Person) => (account.address && other.address ? account.address.toLowerCase() === other.address.toLowerCase() : account.name === other.name);
	return others.some(same) ? [] : [account];
}

const isoDate = (text: string | undefined) => {
	const time = Date.parse(text ?? '');
	return Number.isNaN(time) ? (text ?? '').trim() : new Date(time).toISOString();
};

async function parseEml(bytes: Uint8Array): Promise<EmailMessage> {
	const { default: PostalMime, addressParser, decodeWords } = await loadPostalMime();
	// Forwarded emails stay whole, as files that can be opened, instead of being mixed into this one's text.
	const mail = await PostalMime.parse(bytes, { forceRfc822Attachments: true, maxNestingDepth: 100, maxPartCount: 5000 });
	const attachments = mail.attachments.map((part, i) => {
		const type = part.mimeType.split(';')[0]!.trim();
		return attachment({ name: part.filename, type, blob: new Blob([part.content as BlobPart], { type }), cid: part.contentId }, i);
	});
	for (const [i, file] of attachments.entries())
		if (file.type === 'message/rfc822' && !mail.attachments[i]!.filename) {
			const subject = /^subject:[ \t]*(.+(?:\r?\n[ \t].+)*)/im.exec(await file.blob.slice(0, 65_536).text())?.[1] ?? '';
			file.name = attachmentName(`${fileTitle(decodeWords(subject.replace(/\r?\n[ \t]/g, ' ')), `message-${i + 1}`)}.eml`, file.type, i);
		}
	// The parser gives only the first of several authors.
	const authors = mail.headers.find(({ key, value }) => key === 'from' && value)?.value;
	const from = people(authors ? addressParser(authors) : undefined);
	return {
		format: 'eml',
		subject: mail.subject ?? '',
		from,
		sender: sentBy(people(mail.sender && [mail.sender])[0], from),
		to: people(mail.to),
		cc: people(mail.cc),
		bcc: people(mail.bcc),
		replyTo: people(mail.replyTo),
		date: isoDate(mail.date),
		text: mail.text ?? '',
		unsafeHtml: mail.html ?? '',
		attachments,
		missing: [],
		headers: mail.headers.map(({ originalKey, value }) => ({ name: originalKey, value })),
		sealed: await sealedBy(attachments, !mail.text?.trim() && !mail.html?.trim())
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
			const text = value.replace(/(^|[^\0])\0+$/, '$1');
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
		return { text, html: new TextDecoder(charset).decode(stored).replace(/(^|[^\0])\0+$/, '$1') };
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
	const missing: EmailMessage['missing'] = [];
	for (const [i, entry] of children('__attach_version1.0_').entries()) {
		const file = new Properties(entry, 8, message.charset);
		const inner = file.entry(0x3701, 0x000d);
		const name = file.text(0x3707, 0x3704, 0x3001);
		if (inner && file.number(0x3705) !== 6) {
			if (depth > 9) {
				missing.push({ name: `${fileTitle(new Properties(inner, 24, message.charset).text(0x0037) || name, `message-${i + 1}`)}.eml`, address: '' });
				continue;
			}
			const nested = await parseMsg(inner, 24, depth + 1, message.charset);
			attachments.push(attachment({ name: `${fileTitle(nested.subject || name, `message-${i + 1}`)}.eml`, type: 'message/rfc822', blob: await toEml(nested) }, i));
			continue;
		}
		const data = file.bytes(0x3701);
		// Only a link to a file in the cloud or on a network drive, or an Office object that isn't a file.
		if (!data) {
			missing.push({ name: attachmentName(name, '', i), address: file.text(0x370d) });
			continue;
		}
		attachments.push(attachment({ name, type: file.text(0x370e), blob: new Blob([data as BlobPart]), cid: file.text(0x3712) }, i));
	}

	const person = (name: number, ...addresses: number[]): Person => {
		const address = smtp(...addresses.map((id) => message.text(id)));
		return { name: plainName(message.text(name), address), address };
	};
	const author = person(0x0042, 0x5d02, 0x0065);
	const account = person(0x0c1a, 0x5d01, 0x0c1f);
	let from = author.address ? [author] : people(mail?.from && [mail.from]);
	// Inside a company, the author may have only a name. The account it was sent from is then often the same person's.
	if (!from.length) from = [!author.name || author.name === account.name ? account : author].filter(({ name, address }) => name || address);
	const smime = /^IPM\.Note\.SMIME$/i.test(message.text(0x001a));
	const names = (id: number): Person[] => message.text(id).split(';').map((name) => name.trim()).filter(Boolean).map((name) => ({ name, address: '' }));
	const result: EmailMessage = {
		format: 'msg',
		subject: message.text(0x0037, 0x0070),
		from,
		sender: sentBy(account, [author, ...from].filter(({ name, address }) => name || address)),
		to: recipients.length ? of(1) : names(0x0e04),
		cc: recipients.length ? of(2) : names(0x0e03),
		bcc: recipients.length ? of(3) : names(0x0e02),
		replyTo: people(mail?.replyTo),
		date: message.time(0x0039) || isoDate(mail?.date) || message.time(0x0e06),
		text,
		unsafeHtml: html,
		attachments,
		missing,
		headers: (mail?.headers ?? []).map(({ originalKey, value }) => ({ name: originalKey, value })),
		sealed: (await sealedBy(attachments, smime || (!text.trim() && !html.trim()))) ?? (smime ? 'encrypted' : undefined)
	};
	return markInline(result);
}

/** The headers in an Outlook message as they came, or null if it isn't one. Mails inside a company may have none. */
export function msgHeaders(bytes: Uint8Array): string | null {
	const root = readCompound(bytes);
	if (!root.children.some((child) => child.name.toLowerCase() === '__properties_version1.0')) return null;
	return new Properties(root, 32).text(0x007d).replace(/^Microsoft Mail Internet Headers.*\r?\n/i, '');
}

/** Without marks that show words backwards. The page takes them out of the HTML. */
function straightened(message: EmailMessage): EmailMessage {
	const people = (list: Person[]) => list.map(({ name, address }) => ({ name: straight(name), address: straight(address) }));
	const { subject, date, text, from, sender, to, cc, bcc, replyTo, missing, headers } = message;
	return {
		...message, subject: straight(subject), date: straight(date), text: straight(text), from: people(from), sender: people(sender), to: people(to), cc: people(cc),
		bcc: people(bcc), replyTo: people(replyTo), missing: people(missing), headers: headers.map(({ name, value }) => ({ name, value: straight(value) }))
	};
}

export async function readEmail(file: TFile): Promise<EmailMessage> {
	const { name, blob } = file;
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	if (blob.size > MAX_EMAIL_BYTES) throw new ToolError(phrase('“{name}” is larger than {count} MB, the most this device can open here.', { name, count: MAX_EMAIL_BYTES / 1048576 }));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const other = () => new ToolError(phrase('“{name}” isn’t an email file.', { name }), 'Choose a message saved as .eml or .msg.');
	const read = async () => {
		if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
			const root = readCompound(bytes);
			if (!root.children.some((child) => child.name.toLowerCase() === '__properties_version1.0')) throw other();
			return parseMsg(root);
		}
		const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8192));
		// Apple Mail's .emlx: the message's length on a line of its own, the message, then notes for the app.
		const length = /^(\d{1,10})[ \t]*\r?\n/.exec(head);
		const from = length?.[0].length ?? 0;
		// A byte order mark, a mailbox's "From " line and blank lines come before the message. The parser takes them for its text.
		const start = head.slice(from).replace(/^(?:ï»¿|>?From (?![ \t]*:).*\r?\n|\s)+/, '');
		if (head.includes('\0') || !/^[!-9;-~]+[ \t]*:/.test(start) || !/^(?:from|to|subject|date|received|message-id|mime-version|content-type|return-path|delivered-to|sender|x-[\w-]+)[ \t]*:/im.test(start)) throw other();
		return markInline(await parseEml(bytes.subarray(head.length - start.length, length ? from + Number(length[1]) : undefined)));
	};
	return straightened(await explained(read, phrase('“{name}” is too complex to open safely.', { name }), 'Save it again from the mail app it came from.'));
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
	addresses('Sender', message.sender);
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
	if (message.missing.length) {
		line(`--${mixed}`);
		line('Content-Disposition: attachment; filename="not-included.txt"');
		body('text/plain', `Attachments that aren’t in this copy:\r\n${message.missing.map(missingText).join('\r\n')}\r\n`);
	}
	line(`--${mixed}--`);
	return new Blob(parts, { type: 'message/rfc822' });
}
