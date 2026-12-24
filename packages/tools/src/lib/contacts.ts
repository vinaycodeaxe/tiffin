/** Contacts as a table and back, and finding the ones that are in a list twice. */
import { phrase, ToolError } from '@tiffin/core';
import type { Cell } from './sheets';
import { safeCell } from './table';
import { displayName, emptyContact, fullName, MAX_CONTACTS, type Contact, type Labelled, type PostalAddress } from './vcard';

export type TableLayout = 'plain' | 'google' | 'outlook';

const PLACE = ['street', 'extra', 'box', 'city', 'region', 'postcode', 'country'] as const;
type Place = (typeof PLACE)[number];
type Column = [heading: string, value: (contact: Contact) => string];

const most = (contacts: readonly Contact[], list: 'phones' | 'emails' | 'addresses' | 'urls') => contacts.reduce((n, c) => Math.max(n, c[list].length), 0);
const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);
const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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
	for (const i of numbers(most(contacts, 'urls'))) columns.push([`Website ${i + 1}`, (c) => c.urls[i]?.value ?? '']);
	columns.push(['Birthday', (c) => c.birthday], ['Anniversary', (c) => c.anniversary], ['Groups', (c) => c.groups.join(', ')], ['Notes', (c) => c.notes]);
	return columns.filter(([heading, value]) => heading === 'Name' || contacts.some((c) => value(c)));
}

const split = (c: Contact) => {
	if (c.given || c.family) return c;
	// A name nobody split: the last word is as good a family name as any app would guess.
	const words = displayName(c).split(' ');
	return words.length > 1 ? { ...c, given: words.slice(0, -1).join(' '), family: words.at(-1)! } : { ...c, given: words[0] ?? '' };
};

function googleColumns(contacts: readonly Contact[]): Column[] {
	const columns: Column[] = [
		['Name Prefix', (c) => c.prefix], ['First Name', (c) => split(c).given], ['Middle Name', (c) => c.middle], ['Last Name', (c) => split(c).family], ['Name Suffix', (c) => c.suffix],
		['Nickname', (c) => c.nickname], ['Organization Name', (c) => c.company], ['Organization Title', (c) => c.title], ['Organization Department', (c) => c.department],
		['Birthday', (c) => c.birthday], ['Notes', (c) => c.notes], ['Labels', (c) => c.groups.join(' ::: ')]
	];
	for (const i of numbers(Math.max(1, most(contacts, 'emails')))) columns.push([`E-mail ${i + 1} - Label`, (c) => title(c.emails[i]?.type ?? '')], [`E-mail ${i + 1} - Value`, (c) => c.emails[i]?.value ?? '']);
	for (const i of numbers(Math.max(1, most(contacts, 'phones')))) columns.push([`Phone ${i + 1} - Label`, (c) => c.phones[i]?.type.split(' ').map(title).join(' ') ?? ''], [`Phone ${i + 1} - Value`, (c) => c.phones[i]?.value ?? '']);
	const parts: Record<Place, string> = { street: 'Street', extra: 'Extended Address', box: 'PO Box', city: 'City', region: 'Region', postcode: 'Postal Code', country: 'Country' };
	for (const i of numbers(most(contacts, 'addresses'))) {
		columns.push([`Address ${i + 1} - Label`, (c) => title(c.addresses[i]?.type ?? '')]);
		for (const part of PLACE) columns.push([`Address ${i + 1} - ${parts[part]}`, (c) => c.addresses[i]?.[part] ?? '']);
	}
	for (const i of numbers(most(contacts, 'urls'))) columns.push([`Website ${i + 1} - Label`, (c) => title(c.urls[i]?.type ?? '')], [`Website ${i + 1} - Value`, (c) => c.urls[i]?.value ?? '']);
	return columns;
}

/** Outlook has a fixed set of columns: which numbers fit where, and what's left over. */
function outlookColumns(): Column[] {
	const slots: [string, (type: string) => boolean][] = [
		['Mobile Phone', (t) => t === 'mobile' || t.endsWith(' mobile')], ['Home Phone', (t) => t === 'home'], ['Home Phone 2', (t) => t === 'home'], ['Business Phone', (t) => t === 'work' || t === 'main'], ['Business Phone 2', (t) => t === 'work'],
		['Business Fax', (t) => t === 'work fax' || t === 'fax'], ['Home Fax', (t) => t === 'home fax'], ['Pager', (t) => t.includes('pager')], ['Car Phone', (t) => t === 'car'], ['Other Phone', () => true], ['Primary Phone', () => true]
	];
	const place = (c: Contact) => {
		const placed = new Map<string, string>();
		for (const phone of c.phones) {
			const slot = slots.find(([name, fits]) => !placed.has(name) && fits(phone.type)) ?? slots.find(([name]) => !placed.has(name));
			if (slot) placed.set(slot[0], phone.value);
		}
		return placed;
	};
	const cache = new WeakMap<Contact, Map<string, string>>();
	const phone = (name: string) => (c: Contact) => {
		let placed = cache.get(c);
		if (!placed) cache.set(c, (placed = place(c)));
		return placed.get(name) ?? '';
	};
	const address = (kind: 'home' | 'work' | 'other', part: Place) => (c: Contact) => {
		const own = c.addresses.find((a) => a.type === kind) ?? (kind === 'other' ? c.addresses.find((a) => a.type !== 'home' && a.type !== 'work') : undefined);
		return (part === 'street' && own ? [own.street, own.extra].filter(Boolean).join(', ') : own?.[part]) ?? '';
	};
	const columns: Column[] = [
		['Title', (c) => c.prefix], ['First Name', (c) => split(c).given], ['Middle Name', (c) => c.middle], ['Last Name', (c) => split(c).family], ['Suffix', (c) => c.suffix],
		['Company', (c) => c.company], ['Department', (c) => c.department], ['Job Title', (c) => c.title]
	];
	for (const [kind, name] of [['work', 'Business'], ['home', 'Home'], ['other', 'Other']] as const)
		for (const [part, heading] of [['street', 'Street'], ['city', 'City'], ['region', 'State'], ['postcode', 'Postal Code'], ['country', 'Country/Region'], ['box', 'Address PO Box']] as const) columns.push([`${name} ${heading}`, address(kind, part)]);
	columns.push(...slots.map(([name]): Column => [name, phone(name)]));
	for (const i of numbers(3)) columns.push([i ? `E-mail ${i + 1} Address` : 'E-mail Address', (c) => c.emails[i]?.value ?? '']);
	columns.push(['Birthday', (c) => c.birthday], ['Anniversary', (c) => c.anniversary], ['Categories', (c) => c.groups.join(';')], ['Notes', (c) => c.notes], ['Web Page', (c) => c.urls[0]?.value ?? '']);
	return columns;
}

/** A phone number can start with + and still not be a formula: digits and separators have nothing to run. */
const PHONE_CELL = /^\+[\d\s().-]*$/;
export const safeContactCell = (text: string): string => (PHONE_CELL.test(text) ? text : safeCell(text));

export interface ContactTable {
	headers: string[];
	rows: string[][];
	/** What this layout has no column for. */
	left: { photos: number; phones: number; emails: number; other: number };
}

export function contactTable(contacts: readonly Contact[], layout: TableLayout): ContactTable {
	const columns = layout === 'google' ? googleColumns(contacts) : layout === 'outlook' ? outlookColumns() : plainColumns(contacts);
	const count = (of: (c: Contact) => number) => contacts.reduce((n, c) => n + of(c), 0);
	return {
		headers: columns.map(([heading]) => heading),
		rows: contacts.map((contact) => columns.map(([, value]) => value(contact))),
		left: {
			photos: count((c) => (c.photo ? 1 : 0)),
			phones: layout === 'outlook' ? count((c) => Math.max(0, c.phones.length - 11)) : 0,
			emails: layout === 'outlook' ? count((c) => Math.max(0, c.emails.length - 3)) : 0,
			other: count((c) => (c.other.length ? 1 : 0))
		}
	};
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
	const typed = /^(phone|email|address|website) (\d+) (?:type|label)$/.exec(text);
	if (typed) return { field: 'type', set: `${typed[1]}${typed[2]}` };
	const phone = /^(?:phone|telephone|mobile|cell|tel) (\d+)(?: value)?$/.exec(text);
	if (phone) return { field: 'phone', set: `phone${phone[1]}`, ...(/^(?:mobile|cell)/.test(text) ? { type: 'mobile' } : {}) };
	const email = /^email (\d+)(?: value| address)?$/.exec(text);
	if (email) return { field: 'email', set: `email${email[1]}` };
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

export interface FromTable {
	contacts: Contact[];
	/** Rows with nothing in the chosen columns. */
	skipped: number;
	/** Row numbers with a phone number that a spreadsheet has rounded. */
	shortened: number[];
}

/** `numbers` are the sheet's row numbers, for messages. */
export function contactsFromTable(rows: readonly (readonly string[])[], uses: readonly (ColumnUse | null)[], numbers: readonly number[]): FromTable {
	if (!uses.some((use) => use && use.field !== 'type')) throw new ToolError('Say what at least one column holds.');
	if (rows.length > MAX_CONTACTS) throw new ToolError('This table has more than 50,000 rows, the most that can be converted at once.', 'Split it first.');
	const result: FromTable = { contacts: [], skipped: 0, shortened: [] };
	const typeColumn = new Map(uses.flatMap((use, i) => (use?.field === 'type' && use.set ? [[use.set, i] as const] : [])));
	rows.forEach((row, r) => {
		const contact = emptyContact();
		const addresses = new Map<string, PostalAddress>();
		let used = false;
		uses.forEach((use, i) => {
			const text = (row[i] ?? '').trim();
			if (!use || use.field === 'type' || !text) return;
			used = true;
			const given = typeColumn.has(use.set ?? '') ? (row[typeColumn.get(use.set!)!] ?? '').trim().replace(/^\*\s*/, '').toLowerCase() : '';
			const type = typeName(given) || use.type || 'other';
			// Google puts several values of one kind in a cell.
			const values = text.split(/\s*:::\s*/).filter(Boolean);
			switch (use.field) {
				case 'phone':
					for (const value of values) {
						if (SHORTENED.test(value) && result.shortened.at(-1) !== numbers[r]) result.shortened.push(numbers[r]!);
						contact.phones.push({ value, type });
					}
					break;
				case 'email': for (const value of values) contact.emails.push({ value, type }); break;
				case 'url': for (const value of values) contact.urls.push({ value, type }); break;
				case 'groups': contact.groups.push(...text.split(/\s*(?::::|[,;])\s*/).filter((group) => group && !/^\*/.test(group) && !contact.groups.includes(group))); break;
				case 'address': {
					const key = use.set ?? use.type ?? 'other';
					let address = addresses.get(key);
					if (!address) addresses.set(key, (address = { type, box: '', extra: '', street: '', city: '', region: '', postcode: '', country: '' }));
					address[use.part!] = [address[use.part!], text].filter(Boolean).join(', ');
					break;
				}
				default: contact[use.field] = [contact[use.field], text].filter(Boolean).join(' ');
			}
		});
		contact.addresses.push(...addresses.values());
		contact.name ||= fullName(contact);
		if (used) result.contacts.push(contact);
		else result.skipped++;
	});
	if (!result.contacts.length) throw new ToolError('No contacts were found in the chosen columns.', 'Check that the headings row is right and that each column says what it holds.');
	return result;
}

function typeName(label: string): string {
	if (!label) return '';
	const words = label.split(/[\s_-]+/).map((word) => KINDS[word]);
	return words.every(Boolean) ? [...new Set(words)].join(' ') : label;
}

/** Same number whether it's written 098765 43210, +91 98765 43210 or 98765-43210. */
export function phoneKey(value: string): string {
	const digits = value.normalize('NFKC').replace(/ext.*$/i, '').replace(/[^\d]/g, '');
	return digits.length < 7 ? '' : digits.length >= 10 ? digits.slice(-10) : digits;
}

const emailKey = (value: string) => value.trim().toLowerCase();
const nameKey = (contact: Contact) => {
	const name = displayName(contact).normalize('NFKC').toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
	// Many people are called Ravi. One word alone doesn't make two contacts the same person.
	return name.includes(' ') ? name : '';
};

export interface DuplicateGroup {
	/** Positions in the list. */
	members: number[];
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
			['name', JSON.stringify(contact, (key, value: unknown) => (key === 'data' ? String(value).slice(0, 100) : value))], ['name', nameKey(contact)], ...contact.phones.map((p): ['phone', string] => ['phone', phoneKey(p.value)]), ...contact.emails.map((e): ['email', string] => ['email', emailKey(e.value)])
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
		if (!group) groups.set(at, (group = { members: [], shared: [], identical: false }));
		if (!group.shared.includes(kind)) group.shared.push(kind);
	}
	contacts.forEach((_, i) => groups.get(root(i))?.members.push(i));
	for (const group of groups.values()) group.identical = new Set(group.members.map((i) => JSON.stringify(contacts[i]))).size === 1;
	return [...groups.values()].sort((a, b) => a.members[0]! - b.members[0]!);
}

const SINGLE = ['prefix', 'given', 'middle', 'family', 'suffix', 'nickname', 'company', 'department', 'title', 'birthday', 'anniversary'] as const;
const NAMES: Record<string, string> = { name: 'Name', nickname: 'Nickname', company: 'Company', department: 'Department', title: 'Job title', birthday: 'Birthday', anniversary: 'Anniversary' };

export interface MergedContact {
	contact: Contact;
	/** Values that disagreed and went into the notes. */
	moved: string[];
}

/** One contact with everything the others had. The first one wins where only one value fits; the rest go in its notes. */
export function mergeContacts(list: readonly Contact[]): MergedContact {
	const [first] = list;
	if (!first) throw new ToolError(phrase('Choose at least {count} contacts to merge.', { count: 2 }));
	const same = (a: string, b: string) => a.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() === b.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
	const contact: Contact = structuredClone(first);
	const moved: string[] = [];
	const parts = ['prefix', 'given', 'middle', 'family', 'suffix'] as const;
	// The fullest name, taken whole: half of one name and half of another is nobody.
	const best = [...list].sort((a, b) => parts.filter((p) => b[p]).length - parts.filter((p) => a[p]).length || displayName(b).length - displayName(a).length)[0]!;
	contact.name = best.name || displayName(best);
	for (const part of parts) contact[part] = best[part];
	const unique = <T extends Labelled>(items: T[], key: (item: T) => string): T[] => {
		const out = new Map<string, T>();
		for (const item of items) {
			const at = key(item) || item.value;
			const have = out.get(at);
			if (!have) out.set(at, item);
			// +91 98765 43210 says more than 98765 43210, and "mobile" more than "other".
			else out.set(at, { ...have, value: item.value.startsWith('+') && !have.value.startsWith('+') ? item.value : have.value, type: have.type === 'other' ? item.type : have.type });
		}
		return [...out.values()];
	};
	contact.phones = unique(list.flatMap((c) => c.phones), (p) => phoneKey(p.value));
	contact.emails = unique(list.flatMap((c) => c.emails), (e) => emailKey(e.value));
	contact.urls = unique(list.flatMap((c) => c.urls), (u) => u.value.trim().toLowerCase().replace(/\/$/, ''));
	const addresses = new Map<string, PostalAddress>();
	for (const address of list.flatMap((c) => c.addresses)) {
		const key = PLACE.map((part) => address[part]).join(' ').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
		if (!addresses.has(key)) addresses.set(key, address);
	}
	contact.addresses = [...addresses.values()];
	contact.groups = [...new Set(list.flatMap((c) => c.groups))];
	contact.photo = list.find((c) => c.photo)?.photo;
	const others = new Map(list.flatMap((c) => c.other).map((o) => [`${o.name}:${o.raw}`, o]));
	contact.other = [...others.values()];
	const notes: string[] = [];
	for (const note of list.map((c) => c.notes.trim()).filter(Boolean)) if (!notes.some((have) => same(have, note))) notes.push(note);
	const keep = (field: string, value: string) => {
		const line = `${NAMES[field]}: ${value}`;
		if (!moved.includes(line)) moved.push(line);
	};
	for (const other of list) if (!same(displayName(other), displayName(best)) && displayName(other)) keep('name', displayName(other));
	for (const field of SINGLE) {
		if ((parts as readonly string[]).includes(field)) continue;
		for (const other of list) {
			if (!other[field]) continue;
			if (!contact[field]) contact[field] = other[field];
			else if (!same(contact[field], other[field])) keep(field, other[field]);
		}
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
