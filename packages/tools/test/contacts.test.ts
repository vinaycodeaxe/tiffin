import { describe, expect, it } from 'vitest';
import { read } from 'xlsx';
import { foldLine } from '../src/lib/content-lines';
import { contactRows, contactTable, contactsFromTable, findDuplicateContacts, guessColumns, mergeContacts, phoneKey, safeContactCell, sampleVcf } from '../src/lib/contacts';
import { cellText, readBook, tableOf, writeWorkbook } from '../src/lib/sheets';
import { emptyContact, parseVcards, writeVcard, writeVcards, type Contact, type VcardVersion } from '../src/lib/vcard';
import { file } from './helpers';

const bytes = (text: string, encoding: BufferEncoding = 'utf8') => new Uint8Array(Buffer.from(text, encoding));
const parse = (lines: string[], encoding?: BufferEncoding) => parseVcards(bytes(['BEGIN:VCARD', ...lines, 'END:VCARD', ''].join('\r\n'), encoding)).contacts[0]!;
const make = (part: Partial<Contact>): Contact => ({ ...emptyContact(), ...part });

describe('reading vCards', () => {
	it('reads version 2.1 with quoted-printable Hindi, soft line breaks, bare types and old charsets', () => {
		const contact = parse([
			'VERSION:2.1', 'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=AA=E0=A4=BE=E0=A4=9F=E0=A5=80=E0=A4=B2;=', '=E0=A4=B0=E0=A4=B5=E0=A4=BF', 'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=B0=E0=A4=B5=E0=A4=BF',
			'ORG;CHARSET=ISO-8859-1:Caf\xe9', 'TEL;CELL;PREF:098765 01234', 'TEL;WORK;FAX:+91-20-1234', 'NOTE;ENCODING=QUOTED-PRINTABLE:one=0D=0Atwo\\, C:\\new=', 'ADR;HOME:;;1 Road\\; Flat 2;Pune;;411001;India',
			'PHOTO;ENCODING=BASE64;JPEG:/9j/4AAQ', 'SkZJRgAB', ' AQEASABI', ''
		], 'latin1');
		expect(contact).toMatchObject({
			name: 'रवि', family: 'पाटील', given: 'रवि', company: 'Café', notes: 'one\ntwo\\, C:\\new',
			phones: [{ value: '098765 01234', type: 'mobile', preferred: true }, { value: '+91-20-1234', type: 'work fax' }],
			addresses: [{ type: 'home', street: '1 Road; Flat 2', city: 'Pune', postcode: '411001', country: 'India' }],
			photo: { type: 'image/jpeg', data: '/9j/4AAQSkZJRgABAQEASABI' }
		});
		// No charset given and not UTF-8: what Windows wrote.
		expect(parse(['VERSION:2.1', 'N:M\xfcller;J\xf6rg'], 'latin1').name).toBe('Jörg Müller');
	});

	it('joins letters that folding cut in half, and reads escapes, groups and custom labels', () => {
		const line = Buffer.from('FN:अनीता शर्मा');
		const folded = Buffer.concat([Buffer.from('BEGIN:VCARD\r\nVERSION:3.0\r\n'), line.subarray(0, 10), Buffer.from('\r\n '), line.subarray(10), Buffer.from([
			'', 'N:Sharma;Anita;;Dr.;', 'item1.TEL;type=pref:+91 98765', 'item1.X-ABLabel:Clinic', 'item2.URL:https\\://example.com', 'item2.X-ABLabel:_$!<HomePage>!$_', 'item3.X-ABDATE:2010-02-01', 'item3.X-ABLabel:_$!<Anniversary>!$_',
			'BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-15', 'NOTE:a\\nb\\, c\\; d\\\\e', 'CATEGORIES:Family,Work\\, old', 'X-SOCIALPROFILE;type=twitter:https://twitter.example/a', 'END:VCARD', ''
		].join('\r\n'))]);
		expect(parseVcards(new Uint8Array(folded)).contacts[0]).toMatchObject({
			name: 'अनीता शर्मा', prefix: 'Dr.', phones: [{ value: '+91 98765', type: 'Clinic', preferred: true }], urls: [{ value: 'https://example.com', type: 'home page' }],
			birthday: '--03-15', anniversary: '2010-02-01', notes: 'a\nb, c; d\\e', groups: ['Family', 'Work, old'], other: [{ name: 'X-SOCIALPROFILE', raw: 'https://twitter.example/a' }]
		});
	});

	it('reads version 4.0 links, quoted types, data pictures and partial dates', () => {
		expect(parse(['VERSION:4.0', 'FN:A', 'TEL;VALUE=uri;TYPE="voice,cell";PREF=1:tel:+91-20-1234;ext=12', 'EMAIL;TYPE=work:mailto:a@example.com', 'BDAY:--0315', 'ANNIVERSARY:20100201', 'PHOTO:data:image/png;base64,iVBORw0K', 'NICKNAME;X-NOTE="say ^\'hi^\'^n":Al'])).toMatchObject({
			phones: [{ value: '+91-20-1234 ext. 12', type: 'mobile', preferred: true }], emails: [{ value: 'a@example.com', type: 'work' }], birthday: '--03-15', anniversary: '2010-02-01', photo: { type: 'image/png', data: 'iVBORw0K' }, nickname: 'Al'
		});
	});

	it('copes with UTF-16, cards inside cards, broken lines and files that stop early', () => {
		const wide = new Uint8Array([0xff, 0xfe, ...bytes('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:मीरा\r\nEND:VCARD\r\n', 'utf16le')]);
		expect(parseVcards(wide).contacts[0]!.name).toBe('मीरा');
		const result = parseVcards(bytes(['junk before', 'BEGIN:VCARD', 'VERSION:2.1', 'N:Boss;Big', 'AGENT:', 'BEGIN:VCARD', 'N:Helper;Hal', 'END:VCARD', 'NOTE:first', 'second line', 'END:VCARD', 'BEGIN:VCARD', 'FN:No end', 'BEGIN:VCARD', 'FN:Cut', '???', 'TEL:0123456'].join('\n')));
		expect(result.contacts.map((c) => c.name)).toEqual(['Big Boss', 'No end', 'Cut']);
		expect(result.contacts[0]!.notes).toBe('first\nsecond line');
		expect(result).toMatchObject({ cut: true, unread: [16] });
		for (const text of ['', 'name,phone\nA,1', '\0\x01\x02']) expect(() => parseVcards(bytes(text)), text).toThrow(/No contacts were found/);
	});
});

describe('writing vCards', () => {
	it('folds long lines without changing them, and large photos without taking long', () => {
		for (const text of ['A'.repeat(76), 'Ab9+/'.repeat(1_000_000), 'धन्यवाद 🧺 '.repeat(500), `${'x'.repeat(74)}é`]) {
			const lines = foldLine(text).split('\r\n');
			expect(Math.max(...lines.map((line) => Buffer.byteLength(line)))).toBeLessThanOrEqual(75);
			expect(lines.map((line, i) => (i ? line.slice(1) : line)).join('') === text).toBe(true);
			expect(lines.slice(1).every((line) => line.startsWith(' '))).toBe(true);
		}
	});

	const contact = make({
		name: 'Dr. अनीता; Sharma, Jr.', prefix: 'Dr.', given: 'अनीता', middle: 'के', family: 'Sharma; Rao', suffix: 'Jr.', nickname: 'Anu', company: 'A, B & C; Ltd', department: 'R&D', title: 'Doctor',
		phones: [{ value: '+91 98765 43210', type: 'mobile', preferred: true }, { value: '0020 1234', type: 'work fax' }, { value: '100', type: 'Front desk' }], emails: [{ value: 'a+b@example.com', type: 'home' }],
		addresses: [{ type: 'work', box: '', extra: 'Floor 2', street: '12, MG Road\nNear park', city: 'पुणे', region: 'MH', postcode: '011001', country: 'India' }],
		urls: [{ value: 'https://example.com/a?b=1', type: 'other' }], birthday: '1984-03-15', anniversary: '2010-02-01', groups: ['Family', 'Old, friends'], notes: `long ${'नोट '.repeat(60)}\nend = 100%`, photo: { type: 'image/png', data: 'iVBORw0KGgo'.repeat(30) }
	});

	it.each(['2.1', '3.0', '4.0'] as VcardVersion[])('keeps every field through version %s', (version) => {
		const text = writeVcard(contact, version);
		for (const line of text.split('\r\n')) expect(Buffer.byteLength(line), line).toBeLessThanOrEqual(76);
		if (version === '2.1') expect(text).toMatch(/^[\x20-\x7e\r\n]*$/);
		const back = parseVcards(bytes(text)).contacts[0]!;
		const expected = structuredClone(contact);
		if (version === '2.1') {
			// 2.1 has no way to write a label of your own, nor a comma inside a list.
			expected.phones[2]!.type = 'front-desk';
			expected.groups = ['Family', 'Old', 'friends'];
		}
		expect(back).toEqual(expected);
	});

	it('writes names nobody split, birthdays without a year and properties it has no field for', async () => {
		const plain = make({ name: 'Ravi', birthday: '--03-15', other: [{ name: 'X-SKYPE', params: [['TYPE', 'home,"x']], raw: 'ravi\\,1', label: 'Chat' }] });
		expect(writeVcard(plain, '3.0').split('\r\n')).toEqual(['BEGIN:VCARD', 'VERSION:3.0', 'N:;Ravi;;;', 'FN:Ravi', 'BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-15', `item1.X-SKYPE;TYPE="home,'x":ravi\\,1`, 'item1.X-ABLabel:Chat', 'END:VCARD', '']);
		expect(writeVcard(plain, '4.0')).toContain('BDAY:--0315');
		expect((await writeVcards([plain, plain], '3.0').text()).match(/END:VCARD\r\n/g)).toHaveLength(2);
	});
});

describe('tables', () => {
	const { contacts } = parseVcards(bytes(sampleVcf));

	it('round-trips through its own columns and keeps + and leading zeros in Excel and CSV', async () => {
		const table = contactTable(contacts, 'plain');
		expect(table.headers).not.toContain('Nickname');
		const blob = await writeWorkbook([{ name: 'Contacts', rows: contactRows(table) }]);
		const sheet = read(new Uint8Array(await blob.arrayBuffer())).Sheets.Contacts!;
		const phones = Object.values(sheet).filter((cell: { v?: unknown }) => typeof cell.v === 'string' && /^\+91|^0/.test(cell.v)) as { t: string }[];
		expect(phones).toHaveLength(4);
		expect(phones.every((cell) => cell.t === 's')).toBe(true);

		const book = tableOf((await readBook({ name: 'c.xlsx', type: '', blob })).sheets[0]!);
		const back = contactsFromTable(book.rows.map((row) => row.map(cellText)), guessColumns(book.headers), book.numbers);
		expect(back.contacts.map(({ other: _o, ...c }) => c)).toEqual(contacts.map(({ other: _o, ...c }) => ({ ...c, phones: c.phones.map(({ value, type }) => ({ value, type })) })));
		expect(['+91 98765 43210', '+91-20-1234', '0042', '=1+1', '+1+cmd|x', '-5', '@a'].map(safeContactCell)).toEqual(['+91 98765 43210', '+91-20-1234', '0042', "'=1+1", "'+1+cmd|x", '-5', "'@a"]);
	});

	it('writes and reads the columns of Google Contacts and Outlook', () => {
		for (const layout of ['google', 'outlook'] as const) {
			const table = contactTable(contacts, layout);
			const uses = guessColumns(table.headers);
			const unknown = table.headers.filter((_, i) => !uses[i]);
			expect(unknown).toEqual([]);
			const [first, second] = contactsFromTable(table.rows, uses, [2, 3, 4]).contacts;
			expect(first).toMatchObject({ prefix: 'Dr.', given: 'Anita', family: 'Sharma', company: 'Example Clinic', department: 'Paediatrics', title: 'Doctor', birthday: '1984-03-15' });
			expect(first!.phones).toEqual([{ value: '+91 98765 43210', type: 'mobile' }, { value: '020 1234 5678', type: 'work' }]);
			expect(first!.addresses).toEqual([expect.objectContaining({ type: 'work', street: '12 MG Road', city: 'Pune', region: 'Maharashtra', postcode: '411001', country: 'India' })]);
			expect(second).toMatchObject({ given: 'रवि', family: 'पाटील' });
		}
		const crowded = make({ name: 'A', phones: Array.from({ length: 13 }, (_, i) => ({ value: `${i}`.padStart(7, '1'), type: 'work' })), photo: { url: 'https://x.example/a.png' } });
		const outlook = contactTable([crowded], 'outlook');
		expect(outlook.left).toEqual({ photos: 1, phones: 2, emails: 0, other: 0 });
		expect(outlook.rows[0]!.filter((cell) => /^1{4,}\d+$/.test(cell))).toHaveLength(11);
	});

	it('recognises the headings people use, and warns about numbers Excel has shortened', () => {
		const headers = ['Sr No', 'Full Name', 'Mobile No.', 'WhatsApp Number', 'E-mail ID', 'Office Phone', 'Address', 'City', 'Pin Code', 'Designation', 'DOB', 'Remarks', 'मोबाइल नंबर', 'Title', 'Favourite colour'];
		const uses = guessColumns(headers);
		expect(uses.map((use) => (use ? [use.field, use.type ?? use.part].filter(Boolean).join(':') : '-'))).toEqual([
			'-', 'name', 'phone:mobile', 'phone:mobile', 'email:other', 'phone:work', 'address:other', 'address:other', 'address:other', 'title', 'birthday', 'notes', 'phone:mobile', 'title', '-'
		]);
		const result = contactsFromTable([['1', 'Asha', '9.19877E+11', '', 'a@example.com', '', '1 Road', 'Pune', '011', '', '', '', '', '', 'red'], ['', '', '', '', '', '', '', '', '', '', '', '', '', '', 'blue']], uses, [2, 3]);
		expect(result).toMatchObject({ skipped: 1, shortened: [2] });
		expect(result.contacts[0]!.addresses).toEqual([expect.objectContaining({ street: '1 Road', city: 'Pune', postcode: '011' })]);
		expect(() => contactsFromTable([['x']], [null], [1])).toThrow(/at least one column/);
	});

	it('finds the names by their values when no heading says so', () => {
		const fields = (headers: string[], ...rows: string[][]) => guessColumns(headers, rows).map((use) => use?.field ?? '-');
		expect(fields(['Sr', 'House', 'Student', 'Mobile'], ['1', 'Red', 'आशा', '98'], ['2', 'Blue', 'Ravi Kumar', '97'])).toEqual(['-', '-', 'name', 'phone']);
		expect(fields(['Code', 'Who', 'Mobile'], ['A7', 'Asha', '98'], ['B9', '', '97'])).toEqual(['-', 'name', 'phone']);
		expect(fields(['Student', 'Name'], ['Yes', 'Asha'])).toEqual(['-', 'name']);
		expect(fields(['Zone', 'Company', 'Employee name'], ['East', 'Clinic', 'Asha'])).toEqual(['-', 'company', 'name']);
		expect(fields(['Zone', 'Company'], ['East', 'Clinic'])).toEqual(['-', 'company']);
		expect(fields(['Code', 'Mobile'], ['A7', '98'])).toEqual(['-', 'phone']);
	});
});

describe('duplicates', () => {
	it('suggests contacts that share a number, email or full name, however they are written', () => {
		expect(['+91 98765 43210', '098765 43210', '98765-43210', '0091 (98765) 43210 ext 5'].map(phoneKey)).toEqual(Array(4).fill('9876543210'));
		const list = [
			make({ name: 'Anita Sharma', phones: [{ value: '+91 98765 43210', type: 'mobile' }] }), make({ name: 'Ravi', phones: [{ value: '100', type: 'other' }] }), make({ name: 'Dr Anita', phones: [{ value: '09876543210', type: 'other' }], emails: [{ value: 'A@Example.com', type: 'work' }] }),
			make({ name: 'Ravi', phones: [{ value: '100', type: 'other' }] }), make({ name: 'Someone', emails: [{ value: 'a@example.com', type: 'other' }] }), make({ name: 'Meera  Rao' }), make({ name: 'meera rao' })
		];
		expect(findDuplicateContacts(list)).toEqual([
			{ members: [0, 2, 4], shared: ['phone', 'email'], identical: false }, { members: [1, 3], shared: ['name'], identical: true }, { members: [5, 6], shared: ['name'], identical: false }
		]);
	});

	it('merges without losing anything', () => {
		const a = make({ name: 'Anita', given: 'Anita', company: 'Clinic', phones: [{ value: '09876543210', type: 'other' }], notes: 'Calls after 6', groups: ['Family'], other: [{ name: 'X-A', params: [], raw: '1' }] });
		const b = make({ name: 'Dr. Anita Sharma', prefix: 'Dr.', given: 'Anita', family: 'Sharma', company: 'Hospital', birthday: '1984-03-15', phones: [{ value: '+91 98765 43210', type: 'mobile' }, { value: '020 1234567', type: 'work' }], emails: [{ value: 'a@example.com', type: 'work' }], notes: 'calls  after 6', groups: ['Work', 'Family'], photo: { url: 'https://x.example/p.png' }, other: [{ name: 'X-A', params: [], raw: '1' }] });
		const before = structuredClone([a, b]);
		const { contact, moved } = mergeContacts([a, b]);
		expect(contact).toMatchObject({
			name: 'Dr. Anita Sharma', prefix: 'Dr.', family: 'Sharma', company: 'Clinic', birthday: '1984-03-15', groups: ['Family', 'Work'], photo: { url: 'https://x.example/p.png' },
			phones: [{ value: '+91 98765 43210', type: 'mobile' }, { value: '020 1234567', type: 'work' }], emails: [{ value: 'a@example.com', type: 'work' }], other: [{ raw: '1' }]
		});
		expect(moved).toEqual(['Name: Anita', 'Company: Hospital']);
		expect(contact.notes).toBe('Calls after 6\nName: Anita\nCompany: Hospital');
		expect([a, b]).toEqual(before);
	});
});

it('opens a contacts file exported as .csv with a windows charset', async () => {
	const { sheets } = await readBook(file('c.csv', 'text/csv', new Uint8Array(Buffer.from('Name;Phone\r\nZo\xeb;+31 6 1234\r\n', 'latin1'))));
	const table = tableOf(sheets[0]!);
	expect(contactsFromTable(table.rows.map((row) => row.map(cellText)), guessColumns(table.headers), table.numbers).contacts[0]).toMatchObject({ name: 'Zoë', phones: [{ value: '+31 6 1234' }] });
});
