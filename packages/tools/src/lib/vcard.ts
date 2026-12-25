/** vCard files (.vcf), versions 2.1, 3.0 and 4.0, read as contacts and written back as any of them. */
import { ToolError } from '@tiffin/core';
import { foldLine } from './content-lines';
import { decodeText } from './office-csv';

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
	return decodeText(bytes).text;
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

/** A property while its lines are being collected. A photo has thousands, so they're joined only once, at the end. */
interface Folded {
	parts: string[];
	number: number;
	/** How the value is written. The part before the first colon says so. */
	encoding?: 'quoted' | 'base64' | 'plain';
}

function extend(line: Folded, part: string): void {
	if (part) line.parts.push(part);
	if (line.encoding || !part.includes(':')) return;
	const text = line.parts.join('');
	const head = text.slice(0, text.indexOf(':') + 1);
	line.encoding = /[;=]quoted-printable[;:]/i.test(head) ? 'quoted' : /[;=](?:base64|b)[;:]/i.test(head) ? 'base64' : 'plain';
}

/** Some phones end a quoted-printable value with a stray =, right before the next property. */
const STARTS = /^(?:[\w-]+\.)?(?:BEGIN|END|N|FN|TEL|EMAIL|ADR|ORG|TITLE|ROLE|URL|NOTE|BDAY|PHOTO|LABEL|REV|UID|CATEGORIES|NICKNAME|SOUND|X-[A-Z-]+)(?:;[^:]*)?:/;

/** Join folded lines. Version 2.1 folds at a space that stays, later ones insert the space, and Base64 in 2.1 may not indent at all. */
function unfold(text: string): Line[] {
	const lines: Folded[] = [];
	let old = false;
	text.split(/\r\n|\n|\r/).forEach((line, i) => {
		const last = lines.at(-1);
		if (last?.encoding === 'quoted' && last.parts.at(-1)!.endsWith('=') && !STARTS.test(line)) {
			last.parts.push(last.parts.pop()!.slice(0, -1));
			extend(last, line.replace(/^[ \t](?==)/, ''));
		} else if (last && /^[ \t]/.test(line)) extend(last, last.encoding === 'base64' ? line.trim() : old && last.encoding !== 'quoted' ? line : line.slice(1));
		else if (last?.encoding === 'base64' && /^[A-Za-z0-9+/]+=*$/.test(line)) extend(last, line);
		else if (line.trim()) {
			if (/^version:/i.test(line)) old = line.slice(8).trim() === '2.1';
			const next: Folded = { parts: [], number: i + 1 };
			extend(next, line);
			lines.push(next);
		}
	});
	return lines.map(({ parts, number }) => ({ text: parts.join(''), number }));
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
	const printable = encoding === 'quoted-printable';
	let value = raw;
	if (binary) value = raw.replace(/\s+/g, '');
	// Plain letters are the same in every charset. Version 4 has photos in them, too long to look at each one.
	else if (printable || !/^[\t\x20-\x7e]*$/.test(raw)) value = decodeBytes(printable ? quotedPrintable(raw.replace(/=$/, '')) : toBytes(raw), charset).replace(/\r\n?/g, '\n');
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
const DROPPED = new Set(['VERSION', 'PRODID', 'REV', 'X-ABLABEL', 'X-ABADR', 'BEGIN', 'END', 'PROFILE', 'SORT-STRING']);

/** A name from its parts, for cards and tables that only have those. */
export const fullName = (c: Contact) => [c.prefix, c.given, c.middle, c.family, c.suffix].filter(Boolean).join(' ');
export const displayName = (c: Contact) => c.name || fullName(c) || c.nickname || c.company || c.emails[0]?.value || c.phones[0]?.value || '';
export const addressText = (a: PostalAddress) => [a.street, a.extra, a.box, a.city, a.region, a.postcode, a.country].filter(Boolean).join(', ');
const valuesOf = (...lists: Labelled[][]) => lists.flat().map(({ value }) => value);
/** All about someone in one line, for the notes of the person whose card theirs is in. */
const inWords = (c: Contact) => [...new Set([displayName(c), c.nickname, c.title, c.department, c.company, ...valuesOf(c.phones, c.emails), ...c.addresses.map(addressText), ...valuesOf(c.urls), c.birthday, c.notes.replace(/\s+/g, ' ')])].filter(Boolean).join(', ');

function toContact(card: Property[], old: boolean): Contact {
	const contact = emptyContact();
	const labels = new Map(card.filter((p) => p.group && p.name === 'X-ABLABEL').map((p) => [p.group, unescape(p.value, old)]));
	const text = (p: Property) => unescape(p.value, old);
	const labelled = (p: Property, value: string, phone = false): Labelled => ({ value, type: labelOf(p, labels.get(p.group), phone), ...(isPreferred(p) ? { preferred: true as const } : {}) });
	const notes: string[] = [];
	const groups = new Set<string>();
	/** Addresses as they'd be on an envelope, usually next to the same one in parts. */
	const envelopes: { type: string; street: string }[] = [];
	/** For fields with room for one value. A second nickname, say, is kept as it came. */
	const single = (field: 'name' | 'nickname' | 'title' | 'birthday' | 'anniversary', value: string, p: Property) => {
		if (!contact[field]) contact[field] = value;
		else if (value && value !== contact[field]) contact.other.push(otherOf(p, labels.get(p.group)));
	};
	for (const p of card) {
		switch (p.name) {
			case 'FN': single('name', text(p).replace(/\s+/g, ' '), p); break;
			case 'N': {
				const [family = '', given = '', middle = '', prefix = '', suffix = ''] = fields(p.value, old).map((part) => part.replace(/\s+/g, ' '));
				Object.assign(contact, { family, given, middle, prefix, suffix });
				break;
			}
			case 'NICKNAME': case 'X-NICKNAME': single('nickname', text(p), p); break;
			case 'ORG': {
				const [company = '', ...rest] = fields(p.value, old);
				const department = rest.filter(Boolean).join(', ');
				if (!contact.company && !contact.department) Object.assign(contact, { company, department });
				else if ((company || department) && (company !== contact.company || department !== contact.department)) contact.other.push(otherOf(p, undefined));
				break;
			}
			case 'TITLE': single('title', text(p), p); break;
			case 'TEL': {
				// Version 4 can write numbers as links: tel:+91-20-1234;ext=5. In any other number, ;123 is what to dial after a wait.
				const number = text(p).replace(/;ext=(\d+).*/i, ' ext. $1');
				const value = (/^tel:/i.test(number) ? number.slice(4).replace(/;.*$/, '') : number).trim();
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
				const type = labelOf(p, labels.get(p.group), false);
				if (box || extra || street || city || region || postcode || country) contact.addresses.push({ type, box, extra, street, city, region, postcode, country });
				else envelopes.push({ type, street: p.params.find(([name]) => name === 'LABEL')?.[1] ?? '' });
				break;
			}
			case 'LABEL': envelopes.push({ type: labelOf(p, labels.get(p.group), false), street: text(p) }); break;
			case 'URL': if (text(p)) contact.urls.push(labelled(p, text(p))); break;
			case 'BDAY': single('birthday', dateText(text(p), p.params.find(([name]) => name === 'X-APPLE-OMIT-YEAR')?.[1]), p); break;
			case 'ANNIVERSARY': case 'X-ANNIVERSARY': case 'X-MS-ANNIVERSARY': case 'X-EVOLUTION-ANNIVERSARY': single('anniversary', dateText(text(p), undefined), p); break;
			case 'X-ABDATE':
				if (/anniversary/i.test(labels.get(p.group) ?? '')) single('anniversary', dateText(text(p), undefined), p);
				else contact.other.push(otherOf(p, labels.get(p.group)));
				break;
			case 'X-ANDROID-CUSTOM': {
				// Where Android puts a nickname or an anniversary in version 2.1.
				const [kind = '', value = '', number] = fields(p.value, old);
				if (kind.endsWith('/nickname')) single('nickname', value, p);
				else if (kind.endsWith('/contact_event') && number === '1') single('anniversary', dateText(value, undefined), p);
				else contact.other.push(otherOf(p, undefined));
				break;
			}
			case 'NOTE': notes.push(text(p)); break;
			case 'CATEGORIES': case 'X-CATEGORIES': for (const group of fields(p.value, old, ',')) groups.add(old ? group.replace(/\\,/g, ',') : group); break;
			case 'PHOTO': {
				const photo = photoOf(p, old);
				if (photo && !contact.photo) contact.photo = photo;
				else if (p.value && !(photo && JSON.stringify(photo) === JSON.stringify(contact.photo))) contact.other.push(otherOf(p, labels.get(p.group)));
				break;
			}
			// In version 2.1 the assistant's card comes after it, and is read by parseVcards().
			case 'AGENT': if (p.value) contact.other.push(otherOf(p, labels.get(p.group))); break;
			default: if (!DROPPED.has(p.name)) contact.other.push(otherOf(p, labels.get(p.group)));
		}
	}
	const bare = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
	// Nobody has more addresses than that, and comparing each with each would take long.
	const inParts = contact.addresses.slice(0, 50).map((a) => ({ type: a.type, street: bare(a.street), all: bare(addressText(a)) }));
	for (const { type, street } of envelopes) {
		const said = inParts.some((a) => (a.street ? a.type === type || bare(street).includes(a.street) : a.all.includes(bare(street))));
		if (street && !said) contact.addresses.push({ type, box: '', extra: '', street, city: '', region: '', postcode: '', country: '' });
	}
	groups.delete('');
	contact.groups = [...groups];
	contact.notes = notes.filter(Boolean).join('\n');
	contact.name ||= fullName(contact);
	return contact;
}

const otherOf = (p: Property, label: string | undefined): OtherProperty => ({
	name: p.name,
	params: p.binary ? [...p.params, ['ENCODING', 'b']] : p.params,
	raw: p.value,
	...(label ? { label } : {})
});

/** A logo, sound or key: something only a vCard can hold. */
export const isFile = ({ params, raw }: OtherProperty): boolean => !!raw && (params.some(([key]) => key === 'ENCODING') || /^data:/i.test(raw));
export const otherText = (other: OtherProperty): string => (isFile(other) ? '' : unescape(other.raw, false));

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
	/** The open card, and the ones inside it: assistants, in version 2.1. */
	const open: Property[][] = [];
	/** What those say, for the notes. */
	const inside: string[] = [];
	for (const { text, number } of lines) {
		const begin = /^(?:[\w-]+\.)?(agent(?:;[^:]*)?:\s*)?begin:vcard\s*$/i.exec(text);
		if (begin) {
			const before = open.at(-1)?.at(-1);
			// Only an assistant's card is inside another. Before any other, an end is missing.
			if (!begin[1] && (before?.name !== 'AGENT' || before.value)) while (open.length) end();
			open.push([]);
			continue;
		}
		if (/^(?:[\w-]+\.)?end:vcard\s*$/i.test(text)) {
			end();
			continue;
		}
		const card = open.at(-1);
		// Text outside any card is left over from other formats.
		if (!card) continue;
		const property = readProperty(text);
		if (property) card.push(property);
		else {
			// Some exporters put the line breaks of a note straight into the file.
			const last = card.at(-1);
			if (last?.name === 'NOTE') last.value += `\n${decodeBytes(toBytes(text), undefined)}`;
			else result.unread.push(number);
		}
	}
	result.cut = open.length > 0;
	while (open.length) end();
	if (!result.contacts.length) throw new ToolError('No contacts were found in this file.', 'A .vcf file has a BEGIN:VCARD line for each contact.');
	return result;

	function end() {
		const card = open.pop();
		if (!card) return;
		const version = card.find((p) => p.name === 'VERSION')?.value.trim() || (open.length ? '2.1' : '3.0');
		const contact = toContact(card, version.startsWith('2'));
		if (open.length) return void inside.push(`Assistant: ${inWords(contact)}`);
		contact.notes = [contact.notes, ...inside.splice(0)].filter(Boolean).join('\n');
		if (result.contacts.length === MAX_CONTACTS) throw new ToolError('This file has more than 50,000 contacts, the most that can be opened at once.', 'Export them in smaller groups.');
		if (!result.versions.includes(version)) result.versions.push(version);
		result.contacts.push(contact);
	}
}

const encoder = new TextEncoder();

/** Version 2.1 knows only ASCII, so everything else is spelt out in UTF-8 bytes. */
function quoted(head: string, value: string): string {
	let line = `${head};CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:`;
	const lines: string[] = [];
	for (const byte of encoder.encode(value.replace(/\n/g, '\r\n'))) {
		const spelt = `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
		const piece = byte > 32 && byte < 127 && byte !== 61 ? String.fromCharCode(byte) : spelt;
		if (line.length + piece.length > 75) {
			lines.push(`${line}=`);
			// Spelt out, the first letter of a line can't make it look like the next property, such as EMAIL:.
			line = spelt;
		} else line += piece;
	}
	return [...lines, line].join('\r\n');
}

const PHONE_TYPES: Record<string, string> = { mobile: 'CELL', home: 'HOME', work: 'WORK', fax: 'FAX', pager: 'PAGER', main: 'MAIN', car: 'CAR' };
/** Version 2.1 can only write a label in English letters. */
const ENGLISH = /^[\w -]*$/;

/** What the other labels say, for the notes: Phone (दुकान): 98765 43210. */
function labelsInWords(c: Contact): string[] {
	const lists: [what: string, items: Labelled[]][] = [['Phone', c.phones], ['Email', c.emails], ['Address', c.addresses.map((a) => ({ value: addressText(a), type: a.type }))], ['Website', c.urls]];
	return lists.flatMap(([what, items]) => items.filter(({ type }) => !ENGLISH.test(type)).map(({ type, value }) => `${what} (${type}): ${value}`));
}

/** How many contacts have labels that go into the notes in version 2.1. */
export const notedInOld = (contacts: readonly Contact[]): number => contacts.filter((c) => labelsInWords(c).length).length;

export function writeVcard(contact: Contact, version: VcardVersion): string {
	const old = version === '2.1';
	const lines = ['BEGIN:VCARD', `VERSION:${version}`];
	const escape = (text: string) => (old ? text.replace(/;/g, '\\;') : text.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1'));
	/** Every value passes here, so that a line break in one can never start another property. */
	const add = (head: string, value: string) => {
		const text = value.replace(/\r\n?/g, '\n');
		lines.push(!old ? foldLine(`${head}:${text.replace(/\n/g, '\\n')}`) : /^[\x20-\x7e]*$/.test(text) ? `${head}:${text}` : quoted(head, text));
	};
	/** Base64 in version 2.1 is indented, and a blank line ends it. */
	const addFile = (head: string, data: string) => lines.push(`${head}:\r\n${data.replace(/.{1,74}/g, ' $&\r\n')}`);
	let items = 0;
	const typed = (name: string, type: string, preferred: boolean, value: string, extra: string[] = []) => {
		const words = type.split(' ');
		const known = words.every((word) => PHONE_TYPES[word]);
		const types = [...extra, ...(known ? words.map((word) => PHONE_TYPES[word]!) : []), ...(preferred && version !== '4.0' ? ['PREF'] : [])];
		const params = old ? types.map((t) => `;${t}`).join('') : types.length ? `;TYPE=${(version === '4.0' ? types.map((t) => t.toLowerCase()) : types).join(',')}` : '';
		const pref = preferred && version === '4.0' ? ';PREF=1' : '';
		if (known || type === 'other' || !type || (old && !ENGLISH.test(type))) return add(name + params + pref, value);
		if (old) return add(`${name}${params};X-${type.replace(/ +/g, '-')}`, value);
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
	if (contact.company || contact.department) add('ORG', escape(contact.company) + (contact.department && `;${escape(contact.department)}`));
	if (contact.title) add('TITLE', escape(contact.title));
	for (const { value, type, preferred } of contact.phones) typed('TEL', type, !!preferred, escape(value));
	for (const { value, type, preferred } of contact.emails) typed('EMAIL', type, !!preferred, escape(value), version === '4.0' ? [] : ['INTERNET']);
	for (const a of contact.addresses) typed('ADR', a.type, false, [a.box, a.extra, a.street, a.city, a.region, a.postcode, a.country].map(escape).join(';'));
	for (const { value, type } of contact.urls) typed('URL', type, false, version === '2.1' ? value : value.replace(/([,;])/g, '\\$1'));
	const date = (head: string, text: string) => {
		const [, year = '', month, day] = /^(\d{4}|-)-(\d\d)-(\d\d)$/.exec(text) ?? [];
		if (!year) add(head, escape(text));
		else if (version === '4.0') add(head, `${year === '-' ? '--' : year}${month}${day}`);
		// Before 4.0 a date needs a year. Apple's marker says that this one isn't real.
		else if (year === '-') add(`${head};X-APPLE-OMIT-YEAR=1604`, `1604-${month}-${day}`);
		else add(head, text);
	};
	if (contact.birthday) date('BDAY', contact.birthday);
	if (contact.anniversary) {
		if (version === '4.0') date('ANNIVERSARY', contact.anniversary);
		// Older versions have no property for it, so apps look for their own: Android, Outlook and, in 3.0, an iPhone.
		else for (const head of ['ANNIVERSARY', 'X-ANNIVERSARY']) add(head, escape(contact.anniversary));
		if (version === '3.0') {
			date(`item${++items}.X-ABDATE`, contact.anniversary);
			add(`item${items}.X-ABLabel`, '_$!<Anniversary>!$_');
		}
	}
	if (contact.groups.length) add('CATEGORIES', contact.groups.map((group) => (old ? escape(group).replace(/,/g, '\\,') : escape(group))).join(','));
	const notes = [contact.notes, ...(old ? labelsInWords(contact) : [])].filter(Boolean).join('\n');
	if (notes) add('NOTE', escape(notes));
	if (contact.photo) {
		if ('url' in contact.photo) add(version === '3.0' ? 'PHOTO;VALUE=uri' : old ? 'PHOTO;VALUE=URL' : 'PHOTO', contact.photo.url);
		else {
			const { type, data } = contact.photo;
			const kind = type.replace(/^image\//, '').toUpperCase();
			if (version === '4.0') lines.push(foldLine(`PHOTO:data:${type};base64,${data}`));
			else if (old) addFile(`PHOTO;ENCODING=BASE64;${kind}`, data);
			else lines.push(foldLine(`PHOTO;ENCODING=b;TYPE=${kind}:${data}`));
		}
	}
	for (const { name: other, params, raw, label } of contact.other) {
		const binary = params.some(([key]) => key === 'ENCODING');
		const shown = params.filter(([key]) => key !== 'ENCODING').map(([key, value]) => {
			const clean = value.replace(/[\r\n]+/g, ' ').replace(/"/g, "'");
			return old && key === 'TYPE' ? `;${clean.replace(/[^\w-]+/g, '-')}` : `;${key}=${/[,;:]/.test(clean) ? `"${clean}"` : clean}`;
		}).join('');
		const head = (label ? `item${++items}.` : '') + other + shown + (binary ? (old ? ';ENCODING=BASE64' : ';ENCODING=b') : '');
		if (binary && old) addFile(head, raw);
		else add(head, raw);
		if (label) add(`item${items}.X-ABLabel`, escape(label));
	}
	lines.push('END:VCARD');
	return lines.join('\r\n') + '\r\n';
}

export const writeVcards = (contacts: readonly Contact[], version: VcardVersion): Blob => new Blob(contacts.map((contact) => writeVcard(contact, version)), { type: 'text/vcard' });
