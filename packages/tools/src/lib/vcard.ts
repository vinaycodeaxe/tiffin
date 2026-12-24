/** vCard files (.vcf), versions 2.1, 3.0 and 4.0, read as contacts and written back as any of them. */
import { ToolError } from '@tiffin/core';

export interface Labelled {
	value: string;
	/** 'mobile', 'home', 'work', 'work fax', 'other', or a label someone typed. */
	type: string;
	preferred?: true;
}

export interface PostalAddress {
	type: string;
	box: string;
	extra: string;
	street: string;
	city: string;
	region: string;
	postcode: string;
	country: string;
}

/** A property Tiffin has no field for, kept as it was for the next vCard. */
export interface OtherProperty {
	name: string;
	params: [string, string][];
	/** Decoded, but still escaped. */
	raw: string;
	label?: string;
}

export interface Contact {
	name: string;
	prefix: string;
	given: string;
	middle: string;
	family: string;
	suffix: string;
	nickname: string;
	company: string;
	department: string;
	title: string;
	phones: Labelled[];
	emails: Labelled[];
	addresses: PostalAddress[];
	urls: Labelled[];
	/** YYYY-MM-DD, or --MM-DD without a year, or as written. */
	birthday: string;
	anniversary: string;
	groups: string[];
	notes: string;
	/** Base64, or an address if the picture isn't in the file. */
	photo?: { type: string; data: string } | { url: string };
	other: OtherProperty[];
}

export type VcardVersion = '2.1' | '3.0' | '4.0';

export interface VcardFile {
	contacts: Contact[];
	versions: string[];
	/** Lines that couldn't be read, by number. */
	unread: number[];
	/** The last card has no end, as when a download stops early. */
	cut: boolean;
}

export const MAX_CONTACTS = 50_000;

export const emptyContact = (): Contact => ({
	name: '', prefix: '', given: '', middle: '', family: '', suffix: '', nickname: '', company: '', department: '', title: '',
	phones: [], emails: [], addresses: [], urls: [], birthday: '', anniversary: '', groups: [], notes: '', other: []
});

const latin1 = new TextDecoder('latin1');
/** latin1 as a browser decodes it is Windows-1252, so 80–9F need mapping back to bytes. */
const HIGH = new Map(Array.from({ length: 32 }, (_, i) => [latin1.decode(Uint8Array.of(128 + i)), 128 + i]));
const toBytes = (text: string) => Uint8Array.from(text, (ch) => HIGH.get(ch) ?? ch.charCodeAt(0));

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
	if (charset) {
		try {
			return new TextDecoder(charset).decode(bytes);
		} catch {
			// A name no browser knows. Guess as if there were none.
		}
	}
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

function quotedPrintable(text: string): Uint8Array {
	const out: number[] = [];
	const bytes = toBytes(text);
	for (let i = 0; i < bytes.length; i++) {
		const hex = bytes[i] === 61 ? parseInt(String.fromCharCode(bytes[i + 1] ?? 0, bytes[i + 2] ?? 0), 16) : NaN;
		if (Number.isNaN(hex)) out.push(bytes[i]!);
		else {
			out.push(hex);
			i += 2;
		}
	}
	return Uint8Array.from(out);
}

interface Line {
	text: string;
	number: number;
}

const paramsOf = (text: string) => text.slice(0, text.indexOf(':') + 1 || undefined);
const isQuoted = (text: string) => /[;=]quoted-printable[;:]/i.test(paramsOf(text));
/** Some phones end a quoted-printable value with a stray =, right before the next property. */
const STARTS = /^(?:[\w-]+\.)?(?:BEGIN|END|N|FN|TEL|EMAIL|ADR|ORG|TITLE|ROLE|URL|NOTE|BDAY|PHOTO|LABEL|REV|UID|CATEGORIES|NICKNAME|SOUND|X-[A-Z-]+)(?:;[^:]*)?:/;
const isBase64 = (text: string) => /[;=](?:base64|b)[;:]/i.test(paramsOf(text));

/** Join folded lines. Version 2.1 folds at a space that stays, later ones insert the space, and Base64 in 2.1 may not indent at all. */
function unfold(text: string): Line[] {
	const lines: Line[] = [];
	let old = false;
	text.split(/\r\n|\n|\r/).forEach((line, i) => {
		const last = lines.at(-1);
		if (last && isQuoted(last.text) && last.text.endsWith('=') && !STARTS.test(line)) last.text = last.text.slice(0, -1) + line.replace(/^[ \t](?==)/, '');
		else if (last && /^[ \t]/.test(line)) last.text += isBase64(last.text) ? line.trim() : old && !isQuoted(last.text) ? line : line.slice(1);
		else if (last && line && isBase64(last.text) && /^[A-Za-z0-9+/]+=*$/.test(line)) last.text += line;
		else if (line.trim()) {
			if (/^version:/i.test(line)) old = line.slice(8).trim() === '2.1';
			lines.push({ text: line, number: i + 1 });
		}
	});
	return lines;
}

interface Property {
	group: string;
	name: string;
	params: [string, string][];
	/** Decoded text, still escaped, or Base64. */
	value: string;
	binary: boolean;
}

/** Split outside quotation marks. */
function split(text: string, at: string): string[] {
	const parts: string[] = [];
	let part = '';
	let quoted = false;
	for (const ch of text) {
		if (ch === '"') quoted = !quoted;
		if (ch === at && !quoted) {
			parts.push(part);
			part = '';
		} else part += ch;
	}
	return [...parts, part];
}

function readProperty(line: string): Property | null {
	let quoted = false;
	let colon = -1;
	for (let i = 0; i < line.length; i++) {
		if (line[i] === '"') quoted = !quoted;
		else if (line[i] === ':' && !quoted) {
			colon = i;
			break;
		}
	}
	if (colon < 1) return null;
	const [head, ...rest] = split(line.slice(0, colon), ';');
	const match = /^(?:([\w-]+)\.)?([\w-]+)$/.exec(head!.trim());
	if (!match) return null;
	const params: [string, string][] = [];
	let encoding = '';
	let charset: string | undefined;
	for (const param of rest) {
		const equals = param.indexOf('=');
		const name = (equals < 0 ? '' : param.slice(0, equals)).trim().toUpperCase();
		const value = (equals < 0 ? param : param.slice(equals + 1)).trim();
		if (!value) continue;
		// Version 2.1 leaves the names out: TEL;CELL;VOICE.
		if (name === 'ENCODING' || (!name && /^(?:quoted-printable|base64|b|7bit|8bit)$/i.test(value))) encoding = value.toLowerCase();
		else if (name === 'CHARSET') charset = value.replace(/"/g, '');
		else
			// TYPE="voice,cell" is two types, but quotes keep the commas of anything else.
			for (const item of name === 'TYPE' ? value.replace(/"/g, '').split(',') : split(value, ','))
				params.push([name || 'TYPE', decodeBytes(toBytes(item.replace(/^"|"$/g, '')), undefined).replace(/\^([n^'])/g, (_, c: string) => (c === 'n' ? '\n' : c === '^' ? '^' : '"'))]);
	}
	const raw = line.slice(colon + 1);
	const binary = encoding === 'base64' || encoding === 'b';
	const value = binary ? raw.replace(/\s+/g, '') : decodeBytes(encoding === 'quoted-printable' ? quotedPrintable(raw.replace(/=$/, '')) : toBytes(raw), charset).replace(/\r\n?/g, '\n');
	return { group: (match[1] ?? '').toLowerCase(), name: match[2]!.toUpperCase(), params, value, binary };
}

const unescape = (text: string, old: boolean) =>
	(old ? text.replace(/\\([\\;:])/g, '$1') : text.replace(/\\([\\;:,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))).trim();

/** The parts of a structured value, which are separated by semicolons that aren't escaped. */
function fields(text: string, old: boolean, at = ';'): string[] {
	const parts: string[] = [];
	let part = '';
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '\\' && i + 1 < text.length) part += text[i]! + text[++i]!;
		else if (text[i] === at) {
			parts.push(part);
			part = '';
		} else part += text[i];
	}
	return [...parts, part].map((value) => unescape(value, old));
}
function dateText(value: string, omitYear: string | undefined): string {
	const text = value.trim();
	const m = /^(\d{4})-?(\d\d)-?(\d\d)(?:[T ].*)?$/.exec(text);
	if (m) return m[1] === omitYear || m[1] === '1604' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
	const partial = /^--(\d\d)-?(\d\d)$/.exec(text);
	return partial ? `--${partial[1]}-${partial[2]}` : text;
}

const PLACES = ['home', 'work'];
const PHONES: Record<string, string> = { cell: 'mobile', mobile: 'mobile', iphone: 'mobile', fax: 'fax', pager: 'pager', main: 'main', car: 'car', home: 'home', work: 'work' };

function labelOf(property: Property, label: string | undefined, phone: boolean): string {
	const custom = label?.replace(/^_\$!<(.*)>!\$_$/, '$1').trim();
	if (custom) {
		const known = custom.toLowerCase();
		return PHONES[known] ?? (known === 'homepage' ? 'home page' : ['other', 'home', 'work'].includes(known) ? known : custom);
	}
	const types = property.params.filter(([name]) => name === 'TYPE').map(([, value]) => value.toLowerCase());
	const words = [...PLACES.filter((place) => types.includes(place)), ...(phone ? [...new Set(types.map((type) => PHONES[type]).filter((type) => type && !PLACES.includes(type)))] : [])];
	if (words.length) return words.join(' ');
	const extra = types.find((type) => /^x-/.test(type));
	return extra ? extra.slice(2) : 'other';
}

const isPreferred = (property: Property) => property.params.some(([name, value]) => (name === 'TYPE' && value.toLowerCase() === 'pref') || name === 'PREF');
const DROPPED = new Set(['VERSION', 'PRODID', 'REV', 'X-ABLABEL', 'X-ABADR', 'LABEL', 'BEGIN', 'END', 'PROFILE', 'SORT-STRING']);

/** A name from its parts, for cards and tables that only have those. */
export const fullName = (c: Contact) => [c.prefix, c.given, c.middle, c.family, c.suffix].filter(Boolean).join(' ');
export const displayName = (c: Contact) => c.name || fullName(c) || c.nickname || c.company || c.emails[0]?.value || c.phones[0]?.value || '';

function toContact(card: Property[], old: boolean): Contact {
	const contact = emptyContact();
	const labels = new Map(card.filter((p) => p.group && p.name === 'X-ABLABEL').map((p) => [p.group, unescape(p.value, old)]));
	const text = (p: Property) => unescape(p.value, old);
	const labelled = (p: Property, value: string, phone = false): Labelled => ({ value, type: labelOf(p, labels.get(p.group), phone), ...(isPreferred(p) ? { preferred: true as const } : {}) });
	for (const p of card) {
		switch (p.name) {
			case 'FN': contact.name ||= text(p).replace(/\s+/g, ' '); break;
			case 'N': {
				const [family = '', given = '', middle = '', prefix = '', suffix = ''] = fields(p.value, old).map((part) => part.replace(/\s+/g, ' '));
				Object.assign(contact, { family, given, middle, prefix, suffix });
				break;
			}
			case 'NICKNAME': case 'X-NICKNAME': contact.nickname ||= text(p); break;
			case 'ORG': {
				const [company = '', ...rest] = fields(p.value, old);
				contact.company ||= company;
				contact.department ||= rest.filter(Boolean).join(', ');
				break;
			}
			case 'TITLE': contact.title ||= text(p); break;
			case 'TEL': {
				// Version 4 can write numbers as links: tel:+91-20-1234;ext=5.
				const value = text(p).replace(/^tel:/i, '').replace(/;ext=(\d+).*/i, ' ext. $1').replace(/;.*$/, '').trim();
				if (value) contact.phones.push(labelled(p, value, true));
				break;
			}
			case 'EMAIL': {
				const value = text(p).replace(/^mailto:/i, '');
				if (value) contact.emails.push(labelled(p, value));
				break;
			}
			case 'ADR': {
				const [box = '', extra = '', street = '', city = '', region = '', postcode = '', country = ''] = fields(p.value, old);
				if (box || extra || street || city || region || postcode || country) contact.addresses.push({ type: labelOf(p, labels.get(p.group), false), box, extra, street, city, region, postcode, country });
				break;
			}
			case 'URL': if (text(p)) contact.urls.push(labelled(p, text(p))); break;
			case 'BDAY': contact.birthday ||= dateText(text(p), p.params.find(([name]) => name === 'X-APPLE-OMIT-YEAR')?.[1]); break;
			case 'ANNIVERSARY': case 'X-ANNIVERSARY': case 'X-EVOLUTION-ANNIVERSARY': contact.anniversary ||= dateText(text(p), undefined); break;
			case 'X-ABDATE':
				if (/anniversary/i.test(labels.get(p.group) ?? '')) contact.anniversary ||= dateText(text(p), undefined);
				else contact.other.push(otherOf(p, labels.get(p.group)));
				break;
			case 'NOTE': contact.notes = [contact.notes, text(p)].filter(Boolean).join('\n'); break;
			case 'CATEGORIES': case 'X-CATEGORIES': contact.groups.push(...fields(p.value, old, ',').filter((group) => group && !contact.groups.includes(group))); break;
			case 'PHOTO': contact.photo ??= photoOf(p, old); break;
			default: if (!DROPPED.has(p.name)) contact.other.push(otherOf(p, labels.get(p.group)));
		}
	}
	contact.name ||= fullName(contact);
	return contact;
}

const otherOf = (p: Property, label: string | undefined): OtherProperty => ({
	name: p.name,
	params: p.binary ? [...p.params, ['ENCODING', 'b']] : p.params,
	raw: p.value,
	...(label ? { label } : {})
});

function photoOf(p: Property, old: boolean): Contact['photo'] {
	const data = /^data:([\w./+-]+)(?:;[^,]*)?;base64,(.+)$/is.exec(p.value.replace(/\\,/g, ',').replace(/\\;/g, ';'));
	if (data) return { type: data[1]!.toLowerCase(), data: data[2]!.replace(/\s+/g, '') };
	if (!p.binary) return /^https?:/i.test(p.value) ? { url: unescape(p.value, old) } : undefined;
	const head = p.value.slice(0, 12);
	const type = head.startsWith('/9j') ? 'image/jpeg' : head.startsWith('iVBOR') ? 'image/png' : head.startsWith('R0lG') ? 'image/gif' : head.startsWith('UklG') ? 'image/webp' : 'image/jpeg';
	return p.value ? { type, data: p.value } : undefined;
}

export function parseVcards(bytes: Uint8Array): VcardFile {
	let data = bytes;
	const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
	if (wide) data = new TextEncoder().encode(new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes));
	else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) data = bytes.subarray(3);
	const lines = unfold(latin1.decode(data));
	const result: VcardFile = { contacts: [], versions: [], unread: [], cut: false };
	let card: Property[] | null = null;
	let depth = 0;
	for (const { text, number } of lines) {
		if (/^(?:[\w-]+\.)?begin:vcard\s*$/i.test(text)) {
			// A card without an end, followed by another one.
			if (card && !card.some((p) => p.name === 'AGENT')) {
				finish(card);
				depth = 0;
			}
			if (++depth === 1) card = [];
			continue;
		}
		if (/^(?:[\w-]+\.)?end:vcard\s*$/i.test(text)) {
			if (depth === 1 && card) {
				finish(card);
				card = null;
			}
			depth = Math.max(0, depth - 1);
			continue;
		}
		// Cards inside cards are assistants from version 2.1. Text outside any card is left over from other formats.
		if (!card || depth > 1) continue;
		const property = readProperty(text);
		if (property) card.push(property);
		else {
			// Some exporters put the line breaks of a note straight into the file.
			const last = card.at(-1);
			if (last?.name === 'NOTE') last.value += `\n${decodeBytes(toBytes(text), undefined)}`;
			else result.unread.push(number);
		}
	}
	if (card) {
		finish(card);
		result.cut = true;
	}
	if (!result.contacts.length) throw new ToolError('No contacts were found in this file.', 'A .vcf file has a BEGIN:VCARD line for each contact.');
	return result;

	function finish(properties: Property[]) {
		if (result.contacts.length === MAX_CONTACTS) throw new ToolError('This file has more than 50,000 contacts, the most that can be opened at once.', 'Export them in smaller groups.');
		const version = properties.find((p) => p.name === 'VERSION')?.value.trim() || '3.0';
		if (!result.versions.includes(version)) result.versions.push(version);
		result.contacts.push(toContact(properties, version.startsWith('2')));
	}
}

const encoder = new TextEncoder();

/** Lines of at most 75 bytes, never cut inside a letter. */
function fold(line: string): string {
	if (encoder.encode(line).length <= 75) return line;
	const lines: string[] = [];
	let part = '';
	let size = 0;
	for (const ch of line) {
		const bytes = encoder.encode(ch).length;
		if (size + bytes > 75) {
			lines.push(part);
			part = ' ';
			size = 1;
		}
		part += ch;
		size += bytes;
	}
	return [...lines, part].join('\r\n');
}

/** Version 2.1 knows only ASCII, so everything else is spelt out in UTF-8 bytes. */
function quoted(head: string, value: string): string {
	let line = `${head};CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:`;
	const lines: string[] = [];
	for (const byte of encoder.encode(value.replace(/\r?\n/g, '\r\n'))) {
		const piece = byte > 32 && byte < 127 && byte !== 61 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
		if (line.length + piece.length > 75) {
			lines.push(`${line}=`);
			line = '';
		}
		line += piece;
	}
	return [...lines, line].join('\r\n');
}

const PHONE_TYPES: Record<string, string> = { mobile: 'CELL', home: 'HOME', work: 'WORK', fax: 'FAX', pager: 'PAGER', main: 'MAIN', car: 'CAR' };

export function writeVcard(contact: Contact, version: VcardVersion): string {
	const old = version === '2.1';
	const lines = ['BEGIN:VCARD', `VERSION:${version}`];
	const escape = (text: string) => (old ? text.replace(/;/g, '\\;') : text.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1'));
	const add = (head: string, value: string) => lines.push(old ? (/^[\x20-\x7e]*$/.test(value) ? `${head}:${value}` : quoted(head, value)) : fold(`${head}:${value}`));
	const list = (values: string[]) => values.map(escape).join(';').replace(/;+$/, '');
	let items = 0;
	const typed = (name: string, type: string, preferred: boolean, value: string, extra: string[] = []) => {
		const words = type.split(' ');
		const known = words.every((word) => PHONE_TYPES[word]);
		const types = [...extra, ...(known ? words.map((word) => PHONE_TYPES[word]!) : []), ...(preferred && version !== '4.0' ? ['PREF'] : [])];
		const params = old ? types.map((t) => `;${t}`).join('') : types.length ? `;TYPE=${(version === '4.0' ? types.map((t) => t.toLowerCase()) : types).join(',')}` : '';
		const pref = preferred && version === '4.0' ? ';PREF=1' : '';
		if (known || type === 'other' || !type) return add(name + params + pref, value);
		if (old) return add(`${name}${params};X-${type.replace(/[^\w-]+/g, '-')}`, value);
		const item = `item${++items}`;
		add(`${item}.${name}${params}${pref}`, value);
		add(`${item}.X-ABLabel`, escape(type));
	};

	// Versions 2.1 and 3.0 require N. A name nobody split goes in whole, as phones do it.
	const parts = [contact.family, contact.given, contact.middle, contact.prefix, contact.suffix];
	const name = displayName(contact);
	if (parts.some(Boolean)) add('N', parts.map(escape).join(';'));
	else add('N', `;${escape(name)};;;`);
	add('FN', escape(name));
	if (contact.nickname) add('NICKNAME', escape(contact.nickname));
	if (contact.company || contact.department) add('ORG', list([contact.company, contact.department]));
	if (contact.title) add('TITLE', escape(contact.title));
	for (const { value, type, preferred } of contact.phones) typed('TEL', type, !!preferred, escape(value));
	for (const { value, type, preferred } of contact.emails) typed('EMAIL', type, !!preferred, escape(value), version === '4.0' ? [] : ['INTERNET']);
	for (const a of contact.addresses) typed('ADR', a.type, false, [a.box, a.extra, a.street, a.city, a.region, a.postcode, a.country].map(escape).join(';'));
	for (const { value, type } of contact.urls) typed('URL', type, false, version === '2.1' ? value : value.replace(/([,;])/g, '\\$1'));
	const date = (text: string) => (version === '4.0' ? text.replace(/^(\d{4}|-)-(\d\d)-(\d\d)$/, (_, year: string, month: string, day: string) => `${year === '-' ? '--' : year}${month}${day}`) : text);
	if (contact.birthday) {
		// Before 4.0 a birthday needs a year. Apple's marker says that this one isn't real.
		const noYear = /^--(\d\d-\d\d)$/.exec(contact.birthday);
		if (noYear && version !== '4.0') add('BDAY;X-APPLE-OMIT-YEAR=1604', `1604-${noYear[1]}`);
		else add('BDAY', date(contact.birthday));
	}
	if (contact.anniversary) add(version === '4.0' ? 'ANNIVERSARY' : 'X-ANNIVERSARY', date(contact.anniversary));
	if (contact.groups.length) add('CATEGORIES', contact.groups.map(escape).join(','));
	if (contact.notes) add('NOTE', escape(contact.notes));
	if (contact.photo) {
		if ('url' in contact.photo) add(version === '3.0' ? 'PHOTO;VALUE=uri' : old ? 'PHOTO;VALUE=URL' : 'PHOTO', contact.photo.url);
		else {
			const { type, data } = contact.photo;
			const kind = type.replace(/^image\//, '').toUpperCase();
			if (version === '4.0') lines.push(fold(`PHOTO:data:${type};base64,${data}`));
			else if (old) lines.push(`PHOTO;ENCODING=BASE64;${kind}:`, ...(data.match(/.{1,74}/g) ?? []).map((part) => ` ${part}`), '');
			else lines.push(fold(`PHOTO;ENCODING=b;TYPE=${kind}:${data}`));
		}
	}
	for (const { name: other, params, raw, label } of contact.other) {
		const binary = params.some(([key]) => key === 'ENCODING');
		const shown = params.filter(([key]) => key !== 'ENCODING').map(([key, value]) => {
			const clean = value.replace(/[\r\n]+/g, ' ').replace(/"/g, "'");
			return old && key === 'TYPE' ? `;${clean.replace(/[^\w-]+/g, '-')}` : `;${key}=${/[,;:]/.test(clean) ? `"${clean}"` : clean}`;
		}).join('');
		const head = (label && !old ? `item${++items}.` : '') + other + shown + (binary ? (old ? ';ENCODING=BASE64' : ';ENCODING=b') : '');
		if (binary && old) lines.push(`${head}:`, ...(raw.match(/.{1,74}/g) ?? []).map((part) => ` ${part}`), '');
		else add(head, raw.replace(/\r?\n/g, old ? '\r\n' : '\\n'));
		if (label && !old) add(`item${items}.X-ABLabel`, escape(label));
	}
	lines.push('END:VCARD');
	return lines.join('\r\n') + '\r\n';
}

export const writeVcards = (contacts: readonly Contact[], version: VcardVersion): Blob => new Blob(contacts.map((contact) => writeVcard(contact, version)), { type: 'text/vcard' });
