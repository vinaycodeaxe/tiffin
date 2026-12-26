/** Contacts as a table and back, and finding the ones that are in a list twice. */
import { phrase, ToolError } from '@tiffin/core';
import { compareDates, dateOrder, MONTHS, parseISODate, splitDateTime, today, toISODate, typedDate, type DateOrder, type YMD } from './dates';
import type { Cell } from './sheets';
import { safeCell } from './formula-guard';
import { addressText, displayName, emptyContact, fullName, MAX_CONTACTS, otherText, type Contact, type Labelled, type PostalAddress } from './vcard';

export type TableLayout = 'plain' | 'google' | 'outlook';

const PLACE = ['street', 'extra', 'box', 'city', 'region', 'postcode', 'country'] as const;
type Place = (typeof PLACE)[number];
type Column = [heading: string, value: (contact: Contact) => string];

const most = (contacts: readonly Contact[], list: 'phones' | 'emails' | 'addresses' | 'urls' | ((c: Contact) => unknown[])) => contacts.reduce((n, c) => Math.max(n, (typeof list === 'function' ? list(c) : c[list]).length), 0);
const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);
const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lines = (...texts: string[]) => texts.filter(Boolean).join('\n');
const wordsOf = (text: string) => text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** Worked out once for each contact, however many columns ask. */
function once<T extends object>(work: (c: Contact) => T): (c: Contact) => T {
	const done = new WeakMap<Contact, T>();
	return (c) => {
		let result = done.get(c);
		if (!result) done.set(c, (result = work(c)));
		return result;
	};
}

/** Names for properties that Contact has no field for. Any other goes by what the file calls it. */
const DETAILS: Record<string, string> = { FN: 'Name', ORG: 'Company', TITLE: 'Job title', BDAY: 'Birthday', IMPP: 'Chat', IMADDRESS: 'Chat', GEO: 'Location', TZ: 'Time zone', LANG: 'Language', RELATED: 'Relation', RELATEDNAMES: 'Relation', SOCIALPROFILE: 'Social profile' };
/** What apps write for themselves, such as IDs and settings. It means nothing to people. */
const INTERNAL = /^(?:CLASS:PUBLIC$|(?:CLIENTPIDMAP|KIND|MAILER|SOURCE|UID|XML|X-(?:AB(?:SHOWAS|UID)|ACTIVITY-ALERT|ADDRESSBOOKSERVER|IMAGE|MS-OL|SHARED-PHOTO)[\w-]*):)/i;
/** Android has one property for these three: what it is, its text, a number for its kind and a label. */
const ANDROID = /^vnd\.android\.cursor\.item\/(?:contact_)?(nickname|relation|event);((?:\\.|[^;\\])*);(\d*);((?:\\.|[^;\\])*)/;
const ANDROID_KINDS: Record<string, string[]> = {
	relation: ['', 'Assistant', 'Brother', 'Child', 'Domestic partner', 'Father', 'Friend', 'Manager', 'Mother', 'Parent', 'Partner', 'Referred by', 'Relative', 'Sister', 'Spouse'], event: ['', 'Anniversary', 'Other', 'Birthday']
};

/** A contact's role, chat names, relations and whatever else its vCard says, each with a name for it. */
function details(contact: Contact): Labelled[] {
	return contact.other.flatMap((other) => {
		const android = ANDROID.exec(other.raw);
		const value = otherText(android ? { ...other, raw: android[2]! } : other);
		if (!value || INTERNAL.test(`${other.name}:${value}`)) return [];
		const name = android ? android[1]!.toUpperCase() : other.name.replace(/^X-(?:AB(?=DATE|RELATED)|EVOLUTION-|MS-)?/, '');
		const types = other.params.filter(([key, type]) => (key === 'TYPE' || key === 'X-SERVICE-TYPE') && !/^pref$/i.test(type)).map(([, type]) => type.toLowerCase()).join(', ');
		const kind = android ? android[4] || ANDROID_KINDS[android[1]!]?.[Number(android[3])] : other.label?.replace(/^_\$!<(.*)>!\$_$/, '$1') || types;
		return [{ type: `${DETAILS[name] ?? title(name.toLowerCase().replace(/-/g, ' '))}${kind ? ` (${kind})` : ''}`, value }];
	});
}

/** --03-15 as people write it, for the notes. */
const dayText = (date: string) => date.replace(/^--(0\d|1[0-2])-(\d\d)$/, (_, month: string, day: string) => `${Number(day)} ${MONTHS[Number(month) - 1]}`);

/** What a layout with columns for only the usual things has none for. `dates` is how it wants them written. */
function extras(c: Contact, dates: RegExp): Labelled[] {
	const parts = wordsOf(fullName(c));
	return [
		...((c.given || c.family) && wordsOf(c.name).some((word) => !parts.includes(word)) ? [{ type: 'Name', value: c.name }] : []),
		...(['birthday', 'anniversary'] as const).flatMap((field) => (c[field] && !dates.test(c[field]) ? [{ type: title(field), value: dayText(c[field]) }] : [])), ...details(c)
	];
}

/** Group names that don't come out of a list as they went in, unless they're in quotation marks. */
const isLoose = (name: string) => /[,;]|^"/.test(name);

function groupsIn(text: string): string[] {
	// What Google puts between them, so that a name can have commas.
	if (text.includes(':::')) return text.split(':::').map((name) => name.trim());
	const mark = text.replace(/"[^"]*"/g, '').includes(';') ? ';' : ',';
	const names = text.match(new RegExp(`\\s*"(?:[^"]|"")+"(?=\\s*(?:${mark}|$))|[^${mark}]+`, 'g')) ?? [];
	return names.map((name) => name.trim().replace(/^"((?:[^"]|"")+)"$/, (_, inner: string) => inner.replace(/""/g, '"')));
}

/** Everything a contact has, a column for each. The headings read back without mapping them. */
function plainColumns(contacts: readonly Contact[]): Column[] {
	const columns: Column[] = [
		['Name', displayName], ['Prefix', (c) => c.prefix], ['Given name', (c) => c.given], ['Middle name', (c) => c.middle], ['Family name', (c) => c.family], ['Suffix', (c) => c.suffix],
		['Nickname', (c) => c.nickname], ['Company', (c) => c.company], ['Department', (c) => c.department], ['Job title', (c) => c.title]
	];
	for (const i of numbers(most(contacts, 'phones'))) columns.push([`Phone ${i + 1} type`, (c) => c.phones[i]?.type ?? ''], [`Phone ${i + 1}`, (c) => c.phones[i]?.value ?? '']);
	for (const i of numbers(most(contacts, 'emails'))) columns.push([`Email ${i + 1} type`, (c) => c.emails[i]?.type ?? ''], [`Email ${i + 1}`, (c) => c.emails[i]?.value ?? '']);
	const parts: Record<Place, string> = { street: 'street', extra: 'extra line', box: 'PO box', city: 'city', region: 'state', postcode: 'postcode', country: 'country' };
	for (const i of numbers(most(contacts, 'addresses'))) {
		columns.push([`Address ${i + 1} type`, (c) => c.addresses[i]?.type ?? '']);
		for (const part of PLACE) columns.push([`Address ${i + 1} ${parts[part]}`, (c) => c.addresses[i]?.[part] ?? '']);
	}
	for (const i of numbers(most(contacts, 'urls'))) columns.push([`Website ${i + 1} type`, (c) => c.urls[i]?.type ?? ''], [`Website ${i + 1}`, (c) => c.urls[i]?.value ?? '']);
	const other = once(details);
	for (const i of numbers(most(contacts, other))) columns.push([`Detail ${i + 1} type`, (c) => other(c)[i]?.type ?? ''], [`Detail ${i + 1}`, (c) => other(c)[i]?.value ?? '']);
	columns.push(['Birthday', (c) => c.birthday], ['Anniversary', (c) => c.anniversary], ['Groups', (c) => c.groups.map((name) => (isLoose(name) ? `"${name.replace(/"/g, '""')}"` : name)).join(', ')], ['Notes', (c) => c.notes]);
	return columns.filter(([heading, value]) => heading === 'Name' || contacts.some((c) => value(c)));
}

const split = (c: Contact) => {
	if (c.given || c.family) return c;
	// A name nobody split: the last word is as good a family name as any app would guess.
	const words = displayName(c).split(' ');
	return words.length > 1 ? { ...c, given: words.slice(0, -1).join(' '), family: words.at(-1)! } : { ...c, given: words[0] ?? '' };
};

/** Google takes dates without a year, and has custom fields for anything it has no column for. */
const GOOGLE_DATE = /^(?:\d{4}|-)-\d\d-\d\d$/;

function googleColumns(contacts: readonly Contact[]): Column[] {
	const date = (text: string) => (GOOGLE_DATE.test(text) ? text : '');
	const columns: Column[] = [
		['Name Prefix', (c) => c.prefix], ['First Name', (c) => split(c).given], ['Middle Name', (c) => c.middle], ['Last Name', (c) => split(c).family], ['Name Suffix', (c) => c.suffix],
		['Nickname', (c) => c.nickname], ['Organization Name', (c) => c.company], ['Organization Title', (c) => c.title], ['Organization Department', (c) => c.department],
		['Birthday', (c) => date(c.birthday)], ['Notes', (c) => c.notes], ['Labels', (c) => (c.groups.length === 1 && isLoose(c.groups[0]!) ? [...c.groups, '* myContacts'] : c.groups).join(' ::: ')]
	];
	for (const i of numbers(Math.max(1, most(contacts, 'emails')))) columns.push([`E-mail ${i + 1} - Label`, (c) => title(c.emails[i]?.type ?? '')], [`E-mail ${i + 1} - Value`, (c) => c.emails[i]?.value ?? '']);
	for (const i of numbers(Math.max(1, most(contacts, 'phones')))) columns.push([`Phone ${i + 1} - Label`, (c) => c.phones[i]?.type.split(' ').map(title).join(' ') ?? ''], [`Phone ${i + 1} - Value`, (c) => c.phones[i]?.value ?? '']);
	const parts: Record<Place, string> = { street: 'Street', extra: 'Extended Address', box: 'PO Box', city: 'City', region: 'Region', postcode: 'Postal Code', country: 'Country' };
	for (const i of numbers(most(contacts, 'addresses'))) {
		columns.push([`Address ${i + 1} - Label`, (c) => title(c.addresses[i]?.type ?? '')]);
		for (const part of PLACE) columns.push([`Address ${i + 1} - ${parts[part]}`, (c) => c.addresses[i]?.[part] ?? '']);
	}
	for (const i of numbers(most(contacts, 'urls'))) columns.push([`Website ${i + 1} - Label`, (c) => title(c.urls[i]?.type ?? '')], [`Website ${i + 1} - Value`, (c) => c.urls[i]?.value ?? '']);
	if (contacts.some((c) => date(c.anniversary))) columns.push(['Event 1 - Label', (c) => (date(c.anniversary) ? 'Anniversary' : '')], ['Event 1 - Value', (c) => date(c.anniversary)]);
	const extra = once((c) => extras(c, GOOGLE_DATE));
	for (const i of numbers(most(contacts, extra))) columns.push([`Custom Field ${i + 1} - Label`, (c) => extra(c)[i]?.type ?? ''], [`Custom Field ${i + 1} - Value`, (c) => extra(c)[i]?.value ?? '']);
	return columns;
}

const OUTLOOK_DATE = /^\d{4}-\d\d-\d\d$/;
/** Where Outlook takes a category to end, also inside a name. */
const OUTLOOK_ENDS = /[,;]/;
/** `says` is what a heading tells about its numbers. */
const OUTLOOK_PHONES: [column: string, says: string, fits: (type: string) => boolean][] = [
	['Mobile Phone', 'mobile', (t) => t === 'mobile' || t.endsWith(' mobile')], ['Home Phone', 'home', (t) => t === 'home'], ['Home Phone 2', 'home', (t) => t === 'home'], ['Business Phone', 'work', (t) => t === 'work' || t === 'main'], ['Business Phone 2', 'work', (t) => t === 'work'],
	['Business Fax', 'fax', (t) => t === 'work fax' || t === 'fax'], ['Home Fax', 'home fax', (t) => t === 'home fax'], ['Pager', 'pager', (t) => t.includes('pager')], ['Car Phone', 'car', (t) => t === 'car'], ['Other Phone', 'other', (t) => !/fax|pager/.test(t)], ['Primary Phone', 'other', (t) => !/fax|pager/.test(t)]
];

/** Outlook has a fixed set of columns. Whatever they have no place for goes into the notes, such as whether an email address is for work. */
function outlookCard(c: Contact) {
	const phones = new Map<string, string>();
	const places = new Map<string, PostalAddress>();
	const notes: string[] = [];
	const note = (what: string, value: string, type = 'other') => notes.push(`${what}${type === 'other' ? '' : ` (${type})`}: ${value}`);
	for (const { value, type } of c.phones) {
		const place = OUTLOOK_PHONES.find(([column, , fits]) => !phones.has(column) && fits(type));
		if (place) phones.set(place[0], value);
		if (type !== place?.[1] && !(type === 'work fax' && place)) note('Phone', value, type);
	}
	for (const [i, { value, type }] of c.emails.entries()) if (i > 2 || type !== 'other') note('Email', value, type);
	for (const address of c.addresses) {
		const kind = address.type === 'home' || address.type === 'work' ? address.type : 'other';
		const free = !places.has(kind);
		if (free) places.set(kind, address);
		if (!free || address.type !== kind) note('Address', addressText(address), address.type);
	}
	for (const [i, { value, type }] of c.urls.entries()) if (i || !['other', 'home page'].includes(type)) note('Website', value, type);
	for (const group of c.groups) if (OUTLOOK_ENDS.test(group)) note('Group', group);
	if (c.nickname) note('Nickname', c.nickname);
	for (const { type, value } of extras(c, OUTLOOK_DATE)) note(type, value);
	return { phones, places, notes };
}

function outlookColumns(): Column[] {
	const card = once(outlookCard);
	const date = (text: string) => (OUTLOOK_DATE.test(text) ? text : '');
	const columns: Column[] = [
		['Title', (c) => c.prefix], ['First Name', (c) => split(c).given], ['Middle Name', (c) => c.middle], ['Last Name', (c) => split(c).family], ['Suffix', (c) => c.suffix],
		['Company', (c) => c.company], ['Department', (c) => c.department], ['Job Title', (c) => c.title]
	];
	for (const [kind, name] of [['work', 'Business'], ['home', 'Home'], ['other', 'Other']] as const) {
		const place = (part: Place) => (c: Contact) => card(c).places.get(kind)?.[part] ?? '';
		columns.push([`${name} Street`, (c) => [place('street')(c), place('extra')(c)].filter(Boolean).join(', ')]);
		for (const [part, heading] of [['city', 'City'], ['region', 'State'], ['postcode', 'Postal Code'], ['country', 'Country/Region'], ['box', 'Address PO Box']] as const) columns.push([`${name} ${heading}`, place(part)]);
	}
	columns.push(...OUTLOOK_PHONES.map(([name]): Column => [name, (c) => card(c).phones.get(name) ?? '']));
	for (const i of numbers(3)) columns.push([i ? `E-mail ${i + 1} Address` : 'E-mail Address', (c) => c.emails[i]?.value ?? '']);
	columns.push(['Birthday', (c) => date(c.birthday)], ['Anniversary', (c) => date(c.anniversary)], ['Categories', (c) => c.groups.filter((group) => !OUTLOOK_ENDS.test(group)).join(';')], ['Notes', (c) => lines(c.notes, ...card(c).notes)], ['Web Page', (c) => c.urls[0]?.value ?? '']);
	return columns;
}

/** How many contacts have details that go into the notes in Outlook's layout. */
export const notedForOutlook = (contacts: readonly Contact[]): number => contacts.filter((c) => outlookCard(c).notes.length).length;

/** A phone number can start with + and still not be a formula: digits, separators and an extension have nothing to run. */
const PHONE_CELL = /^\+[\d\s().,;#-]*(?:ext\.? ?\d+)?$/i;
/** But a spreadsheet would add up +91-98765-43210. After an apostrophe phones wouldn't take it, so one dash becomes a space. */
const SUM_CELL = /^\+[\d\s()-]*$/;
export function safeContactCell(text: string): string {
	const safe = safeCell(text);
	if (safe === text || !PHONE_CELL.test(text)) return safe;
	return SUM_CELL.test(text) ? text.replace(/(\d\)?)\s*-\s*(?=[\d(])/, '$1 ') : text;
}

export interface ContactTable {
	headers: string[];
	rows: string[][];
}

export function contactTable(contacts: readonly Contact[], layout: TableLayout): ContactTable {
	const columns = layout === 'google' ? googleColumns(contacts) : layout === 'outlook' ? outlookColumns() : plainColumns(contacts);
	return { headers: columns.map(([heading]) => heading), rows: contacts.map((contact) => columns.map(([, value]) => value(contact))) };
}

/** What a table column holds. The type of a phone, email or address is fixed, or in another column. */
export interface ColumnUse {
	field: 'name' | 'prefix' | 'given' | 'middle' | 'family' | 'suffix' | 'nickname' | 'company' | 'department' | 'title' | 'phone' | 'email' | 'address' | 'url' | 'birthday' | 'anniversary' | 'groups' | 'notes' | 'type';
	type?: string;
	/** Columns with the same number belong to one address, or give each other their type. */
	set?: string;
	part?: Place;
}

const PLAIN_FIELDS: [RegExp, ColumnUse['field']][] = [
	[/^(?:full |display |contact |customer |student |member )?name$|^(?:contact|naam|नाम)$/u, 'name'],
	[/^(?:given|first|fore) ?name$|^first$/, 'given'], [/^middle ?name$|^additional name$/, 'middle'], [/^(?:family|last|sur) ?name$|^last$/, 'family'],
	[/^(?:name )?prefix$|^salutation$/, 'prefix'], [/^(?:name )?suffix$/, 'suffix'], [/^nick ?name$/, 'nickname'],
	[/^(?:organi[sz]ation|company|employer|business|firm)(?: 1)?(?: name)?$/, 'company'], [/^(?:organi[sz]ation (?:1 )?)?department$/, 'department'],
	[/^job title$|^organi[sz]ation (?:1 )?title$|^designation$|^position$|^role$/, 'title'],
	[/^birthday$|^birth ?date$|^date of birth$|^dob$/, 'birthday'], [/^anniversary$|^wedding anniversary$/, 'anniversary'],
	[/^groups?$|^labels?$|^categor(?:y|ies)$|^tags?$|^group membership$/, 'groups'], [/^notes?$|^remarks?$|^comments?$/, 'notes'],
	[/^(?:web ?(?:site|page)|url|homepage)(?: (\d+))?(?: value)?$/, 'url']
];
const PARTS: [RegExp, Place][] = [
	[/^(?:street|address|line 1|address line 1|street 1|formatted|street address)$/, 'street'], [/^(?:extra line|extended address|street 2|street 3|line 2|address line 2|address 2|area|locality)$/, 'extra'], [/^(?:po box|address po box)$/, 'box'],
	[/^(?:city|town|city town)$/, 'city'], [/^(?:state|region|province|county|state province)$/, 'region'], [/^(?:postal ?code|post ?code|zip|zip ?code|pin|pin ?code)$/, 'postcode'], [/^(?:country|country region)$/, 'country']
];
const KINDS: Record<string, string> = { mobile: 'mobile', cell: 'mobile', home: 'home', residence: 'home', business: 'work', work: 'work', office: 'work', company: 'work', other: 'other', fax: 'fax', pager: 'pager', car: 'car', main: 'main', primary: 'main', whatsapp: 'mobile', landline: 'home' };

const tidy = (heading: string) => heading.toLowerCase().replace(/e-?mail/g, 'email').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

function useOf(heading: string, all: readonly string[]): ColumnUse | null {
	const text = tidy(heading);
	const typed = /^(phone|email|address|website|event|relation|custom field|detail) (\d+) (?:type|label)$/.exec(text);
	if (typed) return { field: 'type', set: `${typed[1]}${typed[2]}` };
	// These have a name of their own in another column, and go into the notes with it.
	const detail = /^(event|relation|custom field|detail) (\d+)(?: value)?$/.exec(text);
	if (detail) return { field: 'notes', set: `${detail[1]}${detail[2]}` };
	const phone = /^(?:phone|telephone|mobile|cell|tel) (\d+)(?: value)?$/.exec(text);
	if (phone) return { field: 'phone', set: `phone${phone[1]}`, ...(/^(?:mobile|cell)/.test(text) ? { type: 'mobile' } : {}) };
	const email = /^email (\d+)(?: value| address)?$/.exec(text);
	if (email) return { field: 'email', set: `email${email[1]}` };
	const site = /^website (\d+)(?: value)?$/.exec(text);
	if (site) return { field: 'url', set: `website${site[1]}` };
	const address = /^address (\d+) (.+)$/.exec(text);
	if (address) {
		const part = PARTS.find(([pattern]) => pattern.test(address[2]!))?.[1];
		// Google repeats the whole address in one column, next to its parts.
		if (part && !(address[2] === 'formatted' && all.some((h) => tidy(h) === `address ${address[1]} street`))) return { field: 'address', part, set: `address${address[1]}` };
		return null;
	}
	const plain = PLAIN_FIELDS.find(([pattern]) => pattern.test(text));
	if (plain) return { field: plain[1] };
	// Outlook's Title is Mr or Ms, next to a Job Title.
	if (text === 'title') return { field: all.some((h) => tidy(h) === 'job title') ? 'prefix' : 'title' };
	if (/^(?:(?:primary |personal |work |home |office |business |other )?email(?: id| address)?|mail(?: id)?|email \d+ address)$/.test(text)) return { field: 'email', type: /work|office|business/.test(text) ? 'work' : /personal|home/.test(text) ? 'home' : 'other' };
	const words = text.split(' ').filter((word) => !/^(?:no|number|num|phone|telephone|tel|contact|\d+)$/.test(word));
	const isPhone = /\b(?:phone|mobile|cell|telephone|tel|fax|pager|whatsapp|landline)\b|^contact (?:no|number)$|^(?:मोबाइल|फ़ोन|फोन)/u.test(text);
	if (isPhone && words.every((word) => KINDS[word] || /^[\p{L}\p{M}]+$/u.test(word))) {
		const kinds = [...new Set(words.map((word) => KINDS[word]).filter((kind) => kind !== undefined))];
		if (words.every((word) => KINDS[word]) || /^(?:मोबाइल|फ़ोन|फोन)/u.test(text)) return { field: 'phone', type: kinds.join(' ') || (/मोबाइल/u.test(text) ? 'mobile' : 'other') };
	}
	const placed = /^(home|business|work|office|other|permanent|current) (.+)$/.exec(text);
	const part = PARTS.find(([pattern]) => pattern.test(placed?.[2] ?? text))?.[1];
	if (part) {
		const type = placed ? (KINDS[placed[1]!] ?? placed[1]!) : 'other';
		return { field: 'address', part, type, set: `address-${type}` };
	}
	return null;
}

const PEOPLE = /\b(?:student|customer|client|employee|staff|member|guest|patient|teacher|parent|person|participant|candidate|attendee|volunteer|tenant|owner|supplier|vendor|dealer)s?\b/;

/** Without a heading that means a name, the first few `rows` show which column has them: a class list may say "Student". */
export function guessColumns(headers: readonly string[], rows: readonly (readonly string[])[] = []): (ColumnUse | null)[] {
	const uses = headers.map((heading) => useOf(heading, headers));
	const has = (...fields: ColumnUse['field'][]) => uses.some((use) => use && fields.includes(use.field));
	if (has('name', 'given', 'family', 'nickname')) return uses;
	const wordy = headers.flatMap((_, i) => {
		if (uses[i]) return [];
		const values = rows.map((row) => (row[i] ?? '').trim()).filter(Boolean);
		return values.filter((value) => /[\p{L}\p{M}]{2}/u.test(value) && !/[\p{N}@]/u.test(value)).length * 2 > values.length ? [i] : [];
	});
	const names = wordy.find((i) => PEOPLE.test(tidy(headers[i]!))) ?? (has('company') ? undefined : wordy[0]);
	if (names !== undefined) uses[names] = { field: 'name' };
	return uses;
}

/** A phone number that Excel has turned into 9.19877E+11: the last digits are gone from the file. */
const SHORTENED = /^\d(?:[.,]\d+)?E\+?\d+$/i;

const digitsOf = (text: string) => text.replace(/\P{Nd}/gu, '');

/** Whether a part of a cell is a whole phone number. */
const isNumber = (text: string): boolean => {
	const digits = digitsOf(text);
	// The code of a town or a country alone isn't: 0172/270123 and +49 201/123456 are one number each.
	const least = /^\D*\+/.test(text) ? 9 : digits.startsWith('00') ? 11 : digits.startsWith('0') ? 8 : 6;
	return digits.length >= least && !/[#*]/.test(text);
};

/** Whether a part of a cell goes on with the number before it, as an extension or the last digits of another line do. */
function goesOn(before: string, gap: string, part: string, next: string): boolean {
	const size = digitsOf(part).length;
	// With no space after it, a comma or semicolon can be a pause before a pass code. Two always are.
	if (/^[,;]+$/.test(gap) && !/^\s/.test(part)) return gap.length > 1 || !isNumber(part) || size < Math.min(10, digitsOf(before).length);
	if (/[\\/]/.test(gap)) {
		/** A town's code starts with 0, or makes the rest as long as another number. */
		const isCode = (code: string, rest: string, another: string) => digitsOf(rest).length < 10 && (/^\D*0/.test(code) || digitsOf(code + rest).length === digitsOf(another).length);
		// This part may be the one for the next: 0172/270123/0172/270124. In 555 0100/0101/0102 it's another line, which starts like the last.
		const isLine = digitsOf(next).length === size && [digitsOf(before).at(-size), digitsOf(next)[0]].every((digit) => digit === digitsOf(part)[0]);
		if (size > 2 && !isLine && isNumber(part + next) && isCode(part, next, before)) return false;
		// Or the one for this part ends the last part: 0172/270123 0172/270124. Nothing says where to cut then.
		const [, number = '', code = ''] = /^(.*\S)\s(\d{2,6})\s*$/.exec(before) ?? [];
		if (isNumber(number) && isCode(code, part, number)) return true;
	}
	return !isNumber(part);
}

/** What stood between two values, left at the end of one. With no space, a slash or dash can be part of a web address. */
const LOOSE_ENDS = /^(?:[,;|]\s?|(?:[&\\/\p{Pd}]|or|and|या|और)+\s){1,9}|(?:\s?[,;|]|\s(?:[&\\/\p{Pd}]|or|and|या|और)+){1,9}$/giu;

/** What can stand between several values in one cell, and what a whole one looks like. */
const SEVERAL = {
	// A slash can also stand after a town's code. So it comes last, and first where it has spaces around it.
	// A dash with spaces can be inside a number too, so it only counts before a whole one.
	phone: { between: [/([,;|&\r\n]|[\\/](?=\s?(?:\+|00[1-9])\d)|\p{Pd}?\s(?=(?:\+|00[1-9])\d|\d{10,13}(?!\d)))/u, /(\s(?:[\\/]|or|and|या|और)\s)/i, /([\\/])/], whole: isNumber },
	email: { between: [/([/,;|\r\n]|\s(?=[^\s@<]+@))/], whole: (text: string) => text.includes('@') },
	url: { between: [/([\r\n]|[,;|]?\s(?=https?:|www\.))/i], whole: (text: string) => /\S\.\S/.test(text) }
};

/** "98765 43210 / 91234 56780" is two numbers. A part that can't stand alone stays with the one before it. */
function several(text: string, kind: keyof typeof SEVERAL, level = 0): string[] {
	const { between, whole } = SEVERAL[kind];
	const isPhone = kind === 'phone';
	// A longer text is no list of numbers, and going over it again for each part would take long.
	if (level === between.length || (isPhone && text.length > 1000)) return [text];
	const found: string[] = [];
	let gap = '';
	let done = false;
	text.split(between[level]!).forEach((part, i, parts) => {
		// What stands between the parts is at the odd places.
		if (i % 2 || !part.trim()) return void (gap += part);
		const before = found.at(-1);
		const joined = before !== undefined && (!done || (isPhone ? goesOn(before, gap, part, parts[i + 2] ?? '') : !whole(part)));
		const value = joined ? before + gap + part : part;
		if (joined) found.pop();
		found.push(value);
		// A code such as *121# is all there is to dial, however short.
		done = (joined && done) || whole(isPhone ? value : part) || (isPhone && !joined && /[#*]/.test(part));
		gap = '';
	});
	const values = found.map((part) => part.trim().replace(LOOSE_ENDS, '').trim()).filter(Boolean);
	return (values.length ? values : [text]).flatMap((value) => several(value, kind, level + 1));
}

/** What tables have where there's no date: a dash, or a 0 shown as a date, which is 0/0/00 in Outlook and 1900-01-00 in Excel. */
const isNoDate = (text: string) => /^(?:[-–—.\s]+|n\/?a|nil|none|null)$/i.test(text) || (text.match(/\d+/g) ?? ['?']).every((number) => [0, 1, 1900].includes(Number(number)));

/** A birthday as YYYY-MM-DD, or --MM-DD if it has no year. It's in the past, so 15/3/84 is in 1984. */
function pastDate(text: string, order: DateOrder, now: YMD): string | null {
	const typed = typedDate(splitDateTime(text)[0], order);
	if (!typed) return null;
	// 29 February exists in 2000, so it can be a birthday without a year.
	const date = { y: Number(typed.year || 2000), m: typed.month, d: typed.day };
	if (typed.year.length === 2) {
		date.y += 2000;
		if (compareDates(date, now) > 0) date.y -= 100;
	}
	const iso = toISODate(date);
	if (!parseISODate(iso)) return null;
	return typed.year ? iso : `-${iso.slice(4)}`;
}

export interface FromTable {
	contacts: Contact[];
	/** Rows with nothing in the chosen columns. */
	skipped: number;
	/** Row numbers with a phone number that a spreadsheet has rounded. */
	shortened: number[];
	/** Dates that can't be read. They're in the notes, as the table has them. */
	unread: { row: number; text: string }[];
	/** Which way round the dates are written, or that they could be either. */
	dates: ReturnType<typeof dateOrder>;
}

/** `numbers` are the sheet's row numbers, for messages. `order` counts when the dates could be either way round. */
export function contactsFromTable(rows: readonly (readonly string[])[], uses: readonly (ColumnUse | null)[], numbers: readonly number[], order: DateOrder = 'dmy', now = today()): FromTable {
	if (!uses.some((use) => use && use.field !== 'type')) throw new ToolError('Say what at least one column holds.');
	if (rows.length > MAX_CONTACTS) throw new ToolError('This table has more than 50,000 rows, the most that can be converted at once.', 'Split it first.');
	const isDate = uses.map((use) => use?.field === 'birthday' || use?.field === 'anniversary' || !!use?.set?.startsWith('event'));
	const dates = dateOrder(rows.flatMap((row) => row.filter((_, i) => isDate[i])));
	/** In a table that mixes both ways, only a date that can't be read the other way is sure. */
	const orderOf = (text: string): DateOrder | null => {
		const found = dates === 'mixed' ? dateOrder([text]) : dates;
		if (found === 'dmy' || found === 'mdy') return found;
		return dates === 'mixed' && found === 'unclear' ? null : order;
	};
	const result: FromTable = { contacts: [], skipped: 0, shortened: [], unread: [], dates };
	const typeColumn = new Map(uses.flatMap((use, i) => (use?.field === 'type' && use.set ? [[use.set, i] as const] : [])));
	rows.forEach((row, r) => {
		// CSV files, ours included, can have an apostrophe before a + or - that a spreadsheet would take for a formula.
		const cell = (i: number | undefined) => (row[i ?? -1] ?? '').trim().replace(/^'(?=[=+\-@])/, '');
		const contact = emptyContact();
		const addresses = new Map<string, PostalAddress>();
		const notes: string[] = [];
		let used = false;
		uses.forEach((use, i) => {
			const text = cell(i);
			if (!use || use.field === 'type' || !text) return;
			const label = cell(typeColumn.get(use.set ?? '')).replace(/^\*\s*/, '');
			const field = use.set?.startsWith('event') && /^anniversary$/i.test(label) ? 'anniversary' : use.field;
			if (field === 'birthday' || field === 'anniversary') {
				const by = orderOf(text);
				const date = by && pastDate(text, by, now);
				if (!date && isNoDate(text)) return;
				used = true;
				if (date && (!contact[field] || contact[field] === date)) contact[field] = date;
				else notes.push(`${NAMES[field]}: ${text}`);
				if (!date) result.unread.push({ row: numbers[r]!, text });
				return;
			}
			used = true;
			const type = typeName(label) || use.type || 'other';
			// Google puts several values of one kind in a cell.
			const values = text.split(':::').map((value) => value.trim()).filter(Boolean);
			switch (field) {
				case 'phone':
					for (const value of values.flatMap((part) => several(part, 'phone'))) {
						if (SHORTENED.test(value) && result.shortened.at(-1) !== numbers[r]) result.shortened.push(numbers[r]!);
						contact.phones.push({ value, type });
					}
					break;
				case 'email': for (const value of values.flatMap((part) => several(part, 'email'))) contact.emails.push({ value, type }); break;
				case 'url': for (const value of values.flatMap((part) => several(part, 'url'))) contact.urls.push({ value, type }); break;
				// Google's system groups start with a star.
				case 'groups': contact.groups = [...new Set([...contact.groups, ...groupsIn(text)])].filter((group) => group && !group.startsWith('*')); break;
				case 'address': {
					const key = use.set ?? use.type ?? 'other';
					let address = addresses.get(key);
					if (!address) addresses.set(key, (address = { type, box: '', extra: '', street: '', city: '', region: '', postcode: '', country: '' }));
					address[use.part!] = [address[use.part!], text].filter(Boolean).join(', ');
					break;
				}
				default:
					if (field === 'notes' && label) notes.push(`${label}: ${text}`);
					else contact[field] = [contact[field], text].filter(Boolean).join(' ');
			}
		});
		contact.addresses.push(...addresses.values());
		contact.notes = lines(contact.notes, ...notes);
		contact.name ||= fullName(contact);
		if (used) result.contacts.push(contact);
		else result.skipped++;
	});
	if (!result.contacts.length) throw new ToolError('No contacts were found in the chosen columns.', 'Check that the headings row is right and that each column says what it holds.');
	return result;
}

/** 'mobile', 'work fax' and so on, or the label as someone typed it. */
function typeName(label: string): string {
	const words = label.toLowerCase().split(/[\s_-]+/).map((word) => KINDS[word]);
	return words.every(Boolean) ? [...new Set(words)].join(' ') : label;
}

/** Where a number ends and its extension starts, or what to dial after a pause. */
const EXTENSION = /(?<=\d)(?:[\s(.-]*ext|\s*[,;xpw#]).*$/is;

/** Same number whether it's written 098765 43210, +91 98765 43210 or 98765-43210, and whatever the extension. */
export function phoneKey(value: string): string {
	const digits = value.normalize('NFKC').replace(EXTENSION, '').replace(/[^\d]/g, '');
	return digits.length < 7 ? '' : digits.length >= 10 ? digits.slice(-10) : digits;
}

/** For merging, where one of two equal numbers is dropped: with another extension it isn't the same. */
const lineKey = (value: string) => several(value, 'phone').map((part) => `${phoneKey(part) || part} ${EXTENSION.exec(part.normalize('NFKC'))?.[0].replace(/\D/g, '') ?? ''}`).join('/');

const emailKey = (value: string) => value.trim().toLowerCase();
const nameKey = (contact: Contact) => {
	const name = displayName(contact).normalize('NFKC').toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
	// Many people are called Ravi. One word alone doesn't make two contacts the same person.
	return name.includes(' ') ? name : '';
};

const same = (a: string, b: string) => a.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() === b.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** What a person is called. Apps fill in the company, email address or number of a card without a name, which isn't one. */
function namesOf(c: Contact): string[] {
	const phones = c.phones.map(({ value }) => phoneKey(value)).filter(Boolean);
	const filledIn = (name: string) => [c.company, ...c.emails.map(({ value }) => value)].some((value) => same(value, name)) || (!/\p{L}/u.test(name) && phones.includes(phoneKey(name)));
	return [c.name, fullName(c)].filter((name) => name && !filledIn(name));
}

const listOf = (words: string) => words.normalize('NFKC').split(' ');
const TITLES = new Map<string, 'man' | 'woman' | 'any'>([
	...listOf('mr shri sri shree श्री श्रीमान திரு').map((word) => [word, 'man'] as const),
	...listOf('mrs ms miss smt shrimati श्रीमती सुश्री திருமதி செல்வி').map((word) => [word, 'woman'] as const),
	...listOf('dr prof er adv डॉ डा டாக்டர்').map((word) => [word, 'any'] as const)
]);
/** "Ravi wife", "Ravi Uncle" and "Ravi shop" aren't Ravi, and neither is "Ravi and Asha". Some also come with -ji, as in Bhabhiji. */
const OTHERS = new Set(listOf('and aur wife husband mother mom mum mummy maa father dad papa parents son daughter brother sister uncle aunt aunty auntie cousin nephew niece grandfather grandmother grandpa grandma family jr junior sr senior office home house shop patni pati mata pita beta beti bhabhi bhabi bhaiya bhaiyya bhayya didi chacha chachi mama mami mausi mausa bua fufa tau tai kaka kaki dada dadi nana nani jija ghar dukan dukaan और पत्नी पति माँ मां माता मम्मी पिता पापा बेटा पुत्र बेटी पुत्री भाभी भैया भइया दीदी अंकल आंटी चाचा चाची मामा मामी मौसी मौसा बुआ फूफा ताऊ ताई काका काकी दादा दादी नाना नानी जीजा परिवार घर दुकान दफ्तर दफ़्तर कार्यालय ऑफिस ऑफ़िस'));

interface NameParts {
	words: string[];
	/** Whose title it has: 'man', 'woman', both for a couple, or 'any'. */
	title: string;
	/** Numbers and words that make it someone or something else, as in Flat 101 and Ravi wife. */
	other: string;
}

function nameParts(c: Contact): NameParts {
	const long = wordsOf((namesOf(c)[0] || c.nickname || c.company).replace(/&/g, ' and '));
	// Names are never longer, and comparing them word by word would take long. The rest has to be the same.
	const all = long.slice(0, 20);
	const titles = new Set(all.flatMap((word) => TITLES.get(word) ?? []));
	const isOther = (word: string) => OTHERS.has(word.replace(/(?:ji|जी)$/, '')) || !/\p{L}/u.test(word);
	return { words: all.filter((word) => !TITLES.has(word) && !isOther(word)), title: (['man', 'woman'] as const).filter((title) => titles.has(title)).join() || (titles.size ? 'any' : ''), other: [...all.filter(isOther).sort(), ...long.slice(20)].join(' ') };
}

/** Whether two names can be one person's, as P. Rao and Priya Rao, or Anita and Dr. Anita Sharma. A surname alone isn't enough. */
function agree(a: NameParts, b: NameParts): boolean {
	if ([a, b].some(({ words, other }) => !words.length && !other)) return true;
	if (a.other !== b.other) return false;
	const [short, long] = a.words.length > b.words.length ? [b.words, a.words] : [a.words, b.words];
	// Mr and Mrs Rao are two people, and so may be Dr. Rao and Mrs Rao. Dr. Anita Rao and Mrs Anita Rao are one.
	if (a.title && b.title && a.title !== b.title && (long.length < 2 || (a.title !== 'any' && b.title !== 'any'))) return false;
	const fits = (x = '', y = '') => x === y || ((x.length === 1 || y.length === 1) && x[0] === y[0]);
	const left = [...long];
	// Whole words first, so that an initial doesn't take the place of one.
	for (const word of [...short].sort((x, y) => y.length - x.length)) {
		const at = left.findIndex((other) => fits(word, other));
		if (at < 0) return false;
		left.splice(at, 1);
	}
	return !short.length || short.length === long.length || fits(short[0], long[0]);
}

/** The first members of a group who can only be one person. Nobody, when it's a family or an office that shares a number. */
function onePerson(contacts: readonly Contact[], members: readonly number[]): number[] {
	// Past fifty it's a large office, and comparing everyone with everyone takes long. People can still tick them.
	const people = members.slice(0, 50).map((i) => ({ i, name: nameParts(contacts[i]!) }));
	const fits = new Map(people.map((a) => [a, new Set(people.filter((b) => agree(a.name, b.name)))]));
	// An initial, or a number without a name, can fit two people who don't fit each other. Then it could be either.
	const sure = people.filter((a) => {
		const all = [...fits.get(a)!];
		return all.every((b) => all.every((c) => fits.get(b)!.has(c)));
	});
	return sure.map((a) => sure.filter((b) => fits.get(a)!.has(b))).find((person) => person.length > 1)?.map(({ i }) => i) ?? [];
}

export interface DuplicateGroup {
	/** Positions in the list. */
	members: number[];
	/** Those that look like one person. They start out ticked, and nobody else does. */
	likely: number[];
	shared: ('name' | 'phone' | 'email')[];
	/** Copies of one contact, down to the last detail. */
	identical: boolean;
}

/** Contacts that share a number, an email address or a full name. Suggestions only: families share phones. */
export function findDuplicateContacts(contacts: readonly Contact[]): DuplicateGroup[] {
	const parent = contacts.map((_, i) => i);
	const root = (i: number): number => {
		while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
		return i;
	};
	const seen = new Map<string, number>();
	const links: [number, DuplicateGroup['shared'][number]][] = [];
	contacts.forEach((contact, i) => {
		const keys: [DuplicateGroup['shared'][number], string][] = [
			// The same card twice, however little is on it. Photos are long, so their start will do here.
			['name', JSON.stringify(contact, (key, value: unknown) => (key === 'data' ? String(value).slice(0, 100) : value))], ['name', nameKey(contact)], ...contact.phones.flatMap((p) => several(p.value, 'phone').map((part): ['phone', string] => ['phone', phoneKey(part)])), ...contact.emails.map((e): ['email', string] => ['email', emailKey(e.value)])
		];
		for (const [kind, key] of keys) {
			if (!key) continue;
			const first = seen.get(`${kind} ${key}`);
			if (first === undefined) seen.set(`${kind} ${key}`, i);
			else if (first !== i) {
				links.push([i, kind]);
				const [a, b] = [root(first), root(i)];
				if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
			}
		}
	});
	const groups = new Map<number, DuplicateGroup>();
	for (const [i, kind] of links) {
		const at = root(i);
		let group = groups.get(at);
		if (!group) groups.set(at, (group = { members: [], likely: [], shared: [], identical: false }));
		if (!group.shared.includes(kind)) group.shared.push(kind);
	}
	contacts.forEach((_, i) => groups.get(root(i))?.members.push(i));
	for (const group of groups.values()) {
		group.identical = new Set(group.members.map((i) => JSON.stringify(contacts[i]))).size === 1;
		group.likely = onePerson(contacts, group.members);
	}
	return [...groups.values()].sort((a, b) => a.members[0]! - b.members[0]!);
}

const NAMED = ['prefix', 'given', 'middle', 'family', 'suffix'] as const;
const JOB = ['company', 'department', 'title'] as const;
const NAMES: Record<string, string> = { name: 'Name', nickname: 'Nickname', company: 'Company', department: 'Department', title: 'Job title', birthday: 'Birthday', anniversary: 'Anniversary', phone: 'Phone', email: 'Email', address: 'Address', url: 'Website' };

export interface MergedContact {
	contact: Contact;
	/** Values that disagreed and went into the notes. */
	moved: string[];
}

/** One contact with everything the others had. The first one wins where only one value fits; the rest go in its notes. */
export function mergeContacts(list: readonly Contact[]): MergedContact {
	const [first] = list;
	if (!first) throw new ToolError(phrase('Choose at least {count} contacts to merge.', { count: 2 }));
	const contact: Contact = structuredClone(first);
	const moved: string[] = [];
	const keep = (field: string, value: string, type?: string) => {
		const line = `${NAMES[field]}${type ? ` (${type})` : ''}: ${value}`;
		if (!moved.includes(line)) moved.push(line);
	};
	// The fullest name, taken whole: half of one name and half of another is nobody.
	const ranked = list.map((c) => ({ c, name: namesOf(c)[0] ?? '', parts: NAMED.filter((part) => c[part]).length }));
	const { c: best, name: called } = ranked.sort((a, b) => Number(!a.name) - Number(!b.name) || b.parts - a.parts || b.name.length - a.name.length)[0]!;
	contact.name = called || best.name || fullName(best);
	for (const part of NAMED) contact[part] = best[part];
	/** "mobile" says more than "other". Of two labels that both say something, the second goes into the notes. */
	const labelled = <T extends { type: string }>(field: string, have: T, item: T, value: string): T => {
		if (have.type === 'other') return { ...have, type: item.type };
		if (item.type !== 'other' && item.type !== have.type) keep(field, value, item.type);
		return have;
	};
	const unique = (field: string, items: Labelled[], key: (value: string) => string): Labelled[] => {
		const out = new Map<string, Labelled>();
		for (const item of items) {
			const at = key(item.value);
			const have = out.get(at);
			// +91 98765 43210 says more than 98765 43210.
			out.set(at, have ? { ...item, ...labelled(field, have, item, item.value), value: item.value.startsWith('+') && !have.value.startsWith('+') ? item.value : have.value } : item);
		}
		return [...out.values()];
	};
	contact.phones = unique('phone', list.flatMap((c) => c.phones), lineKey);
	contact.emails = unique('email', list.flatMap((c) => c.emails), emailKey);
	// What comes after the site's name can depend on capital letters.
	contact.urls = unique('url', list.flatMap((c) => c.urls), (value) => value.trim().replace(/^[^/]*(?:\/\/[^/]*)?/, (site) => site.toLowerCase()).replace(/\/$/, ''));
	const addresses = new Map<string, PostalAddress>();
	for (const address of list.flatMap((c) => c.addresses)) {
		const key = PLACE.map((part) => address[part]).join(' ').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
		const have = addresses.get(key);
		addresses.set(key, have ? labelled('address', have, address, addressText(address)) : address);
	}
	contact.addresses = [...addresses.values()];
	contact.groups = [...new Set(list.flatMap((c) => c.groups))];
	// A contact has one photo, and the notes can't hold another. The page says so before photos that differ are merged.
	contact.photo = list.find((c) => c.photo)?.photo;
	contact.other = [...new Map(list.flatMap((c) => c.other).map((other) => [JSON.stringify(other), other])).values()];
	const notes: string[] = [];
	for (const note of list.map((c) => c.notes.trim()).filter(Boolean)) if (!notes.some((have) => same(have, note))) notes.push(note);
	for (const other of list) for (const name of namesOf(other)) if (!same(name, contact.name) && !same(name, fullName(best))) keep('name', name);
	// A job is taken whole too. Another card only adds to it where both say something and agree.
	const jobs = list.filter((c) => JOB.some((field) => c[field]));
	for (const field of JOB) contact[field] = jobs[0]?.[field] ?? '';
	for (const other of jobs) {
		const both = JOB.filter((field) => other[field] && contact[field]);
		if (both.length && both.every((field) => same(other[field], contact[field]))) for (const field of JOB) contact[field] ||= other[field];
	}
	for (const other of jobs) {
		if (JOB.every((field) => !other[field] || same(other[field], contact[field]))) continue;
		const job = JOB.filter((field) => other[field]).map((field) => `${NAMES[field]}: ${other[field]}`).join('\n');
		if (!moved.includes(job)) moved.push(job);
	}
	for (const field of ['nickname', 'birthday', 'anniversary'] as const) for (const other of list) {
		if (!other[field]) continue;
		if (!contact[field]) contact[field] = other[field];
		else if (!same(contact[field], other[field])) keep(field, dayText(other[field]));
	}
	contact.notes = [...notes, ...moved].join('\n');
	return { contact, moved };
}

/** Text cells only: Excel mustn't get the chance to turn +919876543210 into a number. */
export const contactRows = (table: ContactTable): Cell[][] => [table.headers, ...table.rows];

export const sampleVcf = [
	'BEGIN:VCARD', 'VERSION:3.0', 'N:Sharma;Anita;;Dr.;', 'FN:Dr. Anita Sharma', 'ORG:Example Clinic;Paediatrics', 'TITLE:Doctor', 'TEL;TYPE=CELL:+91 98765 43210', 'TEL;TYPE=WORK:020 1234 5678', 'EMAIL;TYPE=WORK:anita@example.com', 'ADR;TYPE=WORK:;;12 MG Road;Pune;Maharashtra;411001;India', 'BDAY:1984-03-15', 'END:VCARD',
	'BEGIN:VCARD', 'VERSION:2.1', 'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=AA=E0=A4=BE=E0=A4=9F=E0=A5=80=E0=A4=B2;=E0=A4=B0=E0=A4=B5=E0=A4=BF', 'TEL;CELL:09876501234', 'END:VCARD',
	'BEGIN:VCARD', 'VERSION:4.0', 'FN:Anita Sharma', 'TEL;VALUE=uri;TYPE=home:tel:+91-98765-43210', 'EMAIL:anita.home@example.com', 'NOTE:Prefers calls after 6 pm', 'END:VCARD', ''
].join('\r\n');
