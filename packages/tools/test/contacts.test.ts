import { describe, expect, it } from 'vitest';
import { read } from 'xlsx';
import { foldLine } from '../src/lib/content-lines';
import { contactRows, contactTable, contactsFromTable, findDuplicateContacts, guessColumns, mergeContacts, notedForOutlook, phoneKey, safeContactCell, sampleVcf, type TableLayout } from '../src/lib/contacts';
import { cellText, readBook, tableOf, writeWorkbook } from '../src/lib/sheets';
import { emptyContact, notedInOld, parseVcards, writeVcard, writeVcards, type Contact, type VcardVersion } from '../src/lib/vcard';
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
		// One letter cut in half doesn't garble the rest of the name.
		expect(parse(['VERSION:3.0', `FN:${Buffer.from('अनीता').toString('latin1').slice(0, -1)}`], 'latin1').name).toBe('अनीत\ufffd');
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
		expect(result.contacts[0]!.notes).toBe('first\nsecond line\nAssistant: Hal Helper');
		expect(result).toMatchObject({ cut: true, unread: [16] });
		for (const text of ['', 'name,phone\nA,1', '\0\x01\x02']) expect(() => parseVcards(bytes(text)), text).toThrow(/No contacts were found/);
	});

	it('reads large photos without going through them again for every line', () => {
		const photo = `/9j/${'A'.repeat(2_000_000)}`;
		const start = performance.now();
		for (const line of [`PHOTO;ENCODING=b;TYPE=JPEG:${photo}`, `PHOTO:data:image/jpeg;base64,${photo}`]) expect(parse(['FN:A', foldLine(line)]).photo).toEqual({ type: 'image/jpeg', data: photo });
		expect(performance.now() - start).toBeLessThan(5000);
	});

	it('reads files with very many notes, groups or unreadable lines', () => {
		const start = performance.now();
		const many = parse(['FN:A', ...Array<string>(80_000).fill('NOTE:a'), ...Array.from({ length: 50_000 }, (_, i) => `CATEGORIES:${i}`), `CATEGORIES:${Array.from({ length: 200_000 }, (_, i) => i).join(',')}`]);
		expect([many.notes.length, many.groups.length]).toEqual([159_999, 200_000]);
		expect(performance.now() - start).toBeLessThan(5000);
	}, 30_000);

	it('keeps an assistant, an address that is only on a label and a second photo', () => {
		const contact = parse([
			'VERSION:2.1', 'N:Boss;Big', 'ADR;HOME:;;1 Old Road;Pune', 'LABEL;HOME;ENCODING=QUOTED-PRINTABLE:1 Old Road=0D=0APune', 'LABEL;WORK;ENCODING=QUOTED-PRINTABLE:12 MG Road=0D=0APune 411001', 'PHOTO;JPEG;ENCODING=BASE64:/9j/AAAA', '', 'PHOTO;PNG;ENCODING=BASE64:iVBORAAA', '',
			'AGENT:', 'BEGIN:VCARD', 'VERSION:2.1', 'N:Helper;Hal', 'TEL;WORK:020 2612 3456', 'EMAIL:hal@example.com', 'END:VCARD', 'TEL:100'
		]);
		expect(contact).toMatchObject({ name: 'Big Boss', notes: 'Assistant: Hal Helper, 020 2612 3456, hal@example.com', phones: [{ value: '100' }], photo: { data: '/9j/AAAA' }, other: [{ name: 'PHOTO', raw: 'iVBORAAA' }] });
		expect(contact.addresses.map(({ type, street }) => [type, street])).toEqual([['home', '1 Old Road'], ['work', '12 MG Road\nPune 411001']]);
		// Only the town is there in parts, once with a fuller label and once with the same.
		const towns = parse(['FN:A', 'ADR;TYPE=HOME:;;;Pune', 'LABEL;TYPE=HOME:Pune', 'LABEL;TYPE=HOME:12 MG Road\\nPune']);
		expect(towns.addresses.map(({ street, city }) => [street, city])).toEqual([['', 'Pune'], ['12 MG Road\nPune', '']]);
		// A card without an end isn't an assistant's, even when an assistant came earlier.
		const { contacts } = parseVcards(bytes(['BEGIN:VCARD', 'N:Boss;Big', 'AGENT:', 'BEGIN:VCARD', 'FN:Hal', 'END:VCARD', 'TEL:100', 'BEGIN:VCARD', 'FN:Next', 'END:VCARD'].join('\r\n')));
		expect(contacts.map(({ name, notes }) => [name, notes])).toEqual([['Big Boss', 'Assistant: Hal'], ['Next', '']]);
	});

	it('keeps what is dialled after a number, and a second nickname or job', () => {
		const phones = parse(['FN:A', 'TEL:+91 20 1234 5678;123', 'TEL:+912012345678\\,\\,123#', 'TEL:tel:+91-20-1234;phone-context=x']).phones;
		expect(phones.map(({ value }) => value)).toEqual(['+91 20 1234 5678;123', '+912012345678,,123#', '+91-20-1234']);
		const twice = parse(['FN:A', 'NICKNAME:Anu', 'NICKNAME:Anu', 'NICKNAME:Didi', 'ORG:Clinic;Sales', 'TITLE:Doctor', 'ORG:College', 'TITLE:Teacher']);
		expect(twice).toMatchObject({ nickname: 'Anu', company: 'Clinic', department: 'Sales', title: 'Doctor' });
		expect(twice.other.map(({ name, raw }) => `${name} ${raw}`)).toEqual(['NICKNAME Didi', 'ORG College', 'TITLE Teacher']);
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
			// A label can't have spaces in 2.1.
			expected.phones[2]!.type = 'front-desk';
		}
		expect(back).toEqual(expected);
		expect(parseVcards(bytes(writeVcard(make({ name: 'A', company: 'Rao & Sons;' }), version))).contacts[0]).toMatchObject({ company: 'Rao & Sons;', department: '' });
	});

	it('puts labels that version 2.1 can’t write into the notes, and keeps those of relations', () => {
		const shop = make({ name: 'A', notes: 'Closed on Monday', phones: [{ value: '98765 43210', type: 'दुकान' }, { value: '100', type: 'work' }], addresses: [{ type: 'गाँव', box: '', extra: '', street: '1 Road', city: 'Pune', region: '', postcode: '', country: '' }], other: [{ name: 'X-ABRELATEDNAMES', params: [], raw: 'Ravi', label: '_$!<Brother>!$_' }] });
		const card = writeVcard(shop, '2.1');
		expect(card).toMatch(/^TEL:98765 43210\r$/m);
		expect(parseVcards(bytes(card)).contacts[0]).toMatchObject({ notes: 'Closed on Monday\nPhone (दुकान): 98765 43210\nAddress (गाँव): 1 Road, Pune', other: [{ raw: 'Ravi', label: '_$!<Brother>!$_' }] });
		expect(notedInOld([shop, contact])).toBe(1);
		expect(parseVcards(bytes(writeVcard(shop, '3.0'))).contacts[0]).toMatchObject({ notes: 'Closed on Monday', phones: [{ type: 'दुकान' }, { type: 'work' }] });
	});

	it('writes large photos in version 2.1', () => {
		const photo = { type: 'image/jpeg', data: `/9j/${'A'.repeat(12_000_000)}` };
		expect(parseVcards(bytes(writeVcard(make({ name: 'A', photo }), '2.1'))).contacts[0]!.photo).toEqual(photo);
	});

	it.each(['3.0', '4.0'] as VcardVersion[])('never lets a line break out of its field in version %s', (version) => {
		const broken = 'x\rTEL:1\r\nEMAIL:evil@example.net\nend';
		const text = broken.replace(/\r\n?/g, '\n');
		const card = writeVcard(make({ name: 'A', birthday: broken, anniversary: broken, notes: broken, urls: [{ value: broken, type: 'other' }], photo: { url: `https://x.example/${broken}` }, other: [{ name: 'X-A', params: [['TYPE', broken]], raw: broken }] }), version);
		expect(card).not.toMatch(/\r(?!\n)|[^\r]\n/);
		expect(parseVcards(bytes(card)).contacts[0]).toMatchObject({ phones: [], emails: [], birthday: text, anniversary: text, notes: text, urls: [{ value: text }], photo: { url: `https://x.example/${text}` }, other: [{ raw: text.replace(/\n/g, '\\n') }] });
	});

	it.each(['3.0', '4.0'] as VcardVersion[])('keeps the backslashes of a web address in version %s', (version) => {
		const urls = [{ value: '\\\\server\\notes, 2026; new.htm', type: 'other' }];
		expect(parseVcards(bytes(writeVcard(make({ name: 'A', urls }), version))).contacts[0]!.urls).toEqual(urls);
	});

	it('never lets a split line pass for another property in version 2.1', () => {
		// Long values go over several lines, and one of these breaks right before EMAIL.
		for (let n = 1; n < 75; n++) {
			const notes = `${'x'.repeat(n)}\nEMAIL:evil@example.net`;
			const card = writeVcard(make({ name: 'A', notes }), '2.1');
			expect(parseVcards(bytes(card)).contacts[0], String(n)).toMatchObject({ notes, emails: [] });
			expect(Math.max(...card.split('\r\n').map((line) => line.length))).toBeLessThan(77);
		}
	});

	it('has nicknames and anniversaries where phones and Outlook look for them', () => {
		const card = (version: VcardVersion) => writeVcard(make({ name: 'A', anniversary: '--02-01' }), version).split('\r\n');
		expect(card('3.0')).toEqual(expect.arrayContaining(['ANNIVERSARY:--02-01', 'X-ANNIVERSARY:--02-01', 'item1.X-ABDATE;X-APPLE-OMIT-YEAR=1604:1604-02-01', 'item1.X-ABLabel:_$!<Anniversary>!$_']));
		expect(card('2.1')).toEqual(expect.arrayContaining(['ANNIVERSARY:--02-01', 'X-ANNIVERSARY:--02-01']));
		expect(parse(card('3.0').slice(1, -2))).toMatchObject({ anniversary: '--02-01', other: [] });
		expect(parse(['FN:A', 'X-MS-ANNIVERSARY;VALUE=DATE:20100201'])).toMatchObject({ anniversary: '2010-02-01', other: [] });
		const android = (kind: string) => `X-ANDROID-CUSTOM:vnd.android.cursor.item/${kind};;;;`;
		expect(parse(['VERSION:2.1', 'N:Rao;Asha', android('nickname;Anu;1'), android('contact_event;2010-02-01;1'), android('relation;Ravi;14')])).toMatchObject({ nickname: 'Anu', anniversary: '2010-02-01', other: [{ raw: 'vnd.android.cursor.item/relation;Ravi;14;;;;' }] });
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
		expect(['+91 98765 43210', '+91-20-1234 ext. 5', '0042', '=1+1', '+1+cmd|x', '-5', '@a'].map(safeContactCell)).toEqual(['+91 98765 43210', '+91-20-1234 ext. 5', '0042', "'=1+1", "'+1+cmd|x", '-5', "'@a"]);
		// A spreadsheet would add these up, and phones would refuse them after an apostrophe.
		expect(['+91-98765-43210', '+(91)-9876543210', '+1 - 202 - 555 - 0143'].map(safeContactCell)).toEqual(['+91 98765-43210', '+(91) 9876543210', '+1 202 - 555 - 0143']);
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
	});

	/** What each layout says about one contact, by its headings. */
	const cells = (contact: Contact, layout: TableLayout) => {
		const { headers, rows } = contactTable([contact], layout);
		return Object.fromEntries(headers.map((heading, i) => [heading, rows[0]![i]!]).filter(([, value]) => value));
	};

	it('has a place for every detail in each layout', () => {
		const full = parse([
			'N:Sharma;Anita;;;', 'FN:Anita Sharma', 'NICKNAME:Anu', 'ROLE:Paediatrician', 'IMPP;X-SERVICE-TYPE=Skype:skype:anita', 'item1.X-ABRELATEDNAMES:Ravi', 'item1.X-ABLabel:_$!<Spouse>!$_', 'GEO:18.52;73.85', 'X-ANDROID-CUSTOM:vnd.android.cursor.item/relation;Asha;13;;;', 'UID:42', 'CLASS:PUBLIC', 'MAILER:Microsoft Exchange', 'X-SHARED-PHOTO-DISPLAY-PREF:ALWAYS_ASK',
			'X-ANNIVERSARY:2010-02-01', 'BDAY:--0315', 'URL:https://a.example', 'item3.URL:https://b.example', 'item3.X-ABLabel:Blog', 'ADR;TYPE=HOME:;;1 Old Road;Pune;;411001;India', 'ADR;TYPE=HOME:;;2 New Road;Nashik;;422001;India', 'item2.TEL:100', 'item2.X-ABLabel:Front desk', ...Array.from({ length: 5 }, (_, i) => `TEL;TYPE=WORK:020 2612 000${i}`)
		]);
		const others = { Role: 'Paediatrician', 'Chat (skype)': 'skype:anita', 'Relation (Spouse)': 'Ravi', Location: '18.52;73.85', 'Relation (Sister)': 'Asha' };
		const numbered = (type: (n: number) => string, value: (n: number) => string) => Object.fromEntries(Object.entries(others).flatMap(([name, text], i) => [[type(i + 1), name], [value(i + 1), text]]));
		const plain = cells(full, 'plain');
		expect(plain).toMatchObject({ Nickname: 'Anu', 'Phone 1 type': 'Front desk', 'Website 2': 'https://b.example', 'Address 2 city': 'Nashik', Birthday: '--03-15', Anniversary: '2010-02-01', ...numbered((n) => `Detail ${n} type`, (n) => `Detail ${n}`) });
		const google = cells(full, 'google');
		expect(google).toMatchObject({ Nickname: 'Anu', 'Website 2 - Value': 'https://b.example', 'Address 2 - City': 'Nashik', Birthday: '--03-15', 'Event 1 - Label': 'Anniversary', 'Event 1 - Value': '2010-02-01', ...numbered((n) => `Custom Field ${n} - Label`, (n) => `Custom Field ${n} - Value`) });

		// A fifth work number isn't a home number or a fax: what fits nowhere is in the notes.
		const outlook = cells(full, 'outlook');
		expect(outlook).toMatchObject({ 'Other Phone': '100', 'Business Phone 2': '020 2612 0001', 'Primary Phone': '020 2612 0002', Anniversary: '2010-02-01', 'Web Page': 'https://a.example' });
		expect(Object.keys(outlook).filter((heading) => /Phone|Fax|Birthday/.test(heading))).toHaveLength(4);
		expect(outlook.Notes!.split('\n')).toEqual([
			'Phone (Front desk): 100', 'Phone (work): 020 2612 0002', 'Phone (work): 020 2612 0003', 'Phone (work): 020 2612 0004', 'Address (home): 2 New Road, Nashik, 422001, India', 'Website (Blog): https://b.example', 'Nickname: Anu', 'Birthday: 15 March', ...Object.entries(others).map(([name, text]) => `${name}: ${text}`)
		]);
		expect(notedForOutlook([full, contacts[1]!])).toBe(1);

		for (const table of [plain, google]) {
			const back = contactsFromTable([Object.values(table)], guessColumns(Object.keys(table)), [2]).contacts[0]!;
			expect(back).toMatchObject({ birthday: '--03-15', anniversary: '2010-02-01', nickname: 'Anu', urls: [{ type: 'other' }, { value: 'https://b.example', type: 'Blog' }] });
			expect(back.notes.split('\n')).toEqual(Object.entries(others).map(([name, text]) => `${name}: ${text}`));
		}
	});

	it('says in the notes which kind of number, email address or website it is where Outlook has no column for that', () => {
		const contact = make({ name: 'A', phones: [{ value: '1', type: 'mobile' }, { value: '2', type: 'mobile' }], emails: [{ value: 'a@example.com', type: 'home' }, { value: 'b@example.com', type: 'other' }], urls: [{ value: 'https://a.example', type: 'work' }], groups: ['Work, Pune', 'Family'] });
		expect(cells(contact, 'outlook')).toMatchObject({ 'Mobile Phone': '1', 'Other Phone': '2', 'E-mail 2 Address': 'b@example.com', Categories: 'Family', Notes: 'Phone (mobile): 2\nEmail (home): a@example.com\nWebsite (work): https://a.example\nGroup: Work, Pune' });
	});

	it.each(['plain', 'google'] as TableLayout[])('keeps a group with a comma in its name whole in the %s layout', (layout) => {
		for (const groups of [['Work, Pune'], ['Family', 'Work, Pune', 'Class "A"; old', '"Best"']]) {
			const { headers, rows } = contactTable([make({ name: 'A', groups })], layout);
			expect(contactsFromTable(rows, guessColumns(headers), [2]).contacts[0]!.groups).toEqual(groups);
		}
	});

	it('makes every number, email address and website in a cell one of its own', () => {
		const read = (field: 'phone' | 'email' | 'url', text: string) => contactsFromTable([['A', text]], [{ field: 'name' }, { field }], [2]).contacts[0]![`${field}s` as const].map(({ value }) => value);
		for (const between of [' / ', ',', '; ', '\r\n', '\n\n']) expect(read('phone', `98765 43210${between}91234 56780`), between).toEqual(['98765 43210', '91234 56780']);
		expect(read('phone', '9876543210 +91 91234 56780')).toEqual(['9876543210', '+91 91234 56780']);
		// A slash can also stand after a town's code, in one of them or in both.
		for (const pair of [['011/23456789', '011/23456790'], ['0172/270123', '0172/270124'], ['040/123456', '04527/1234'], ['040/123456', '04527/12345'], ['0461/8090', '0461/8091'], ['212/555-0100', '646/555-0101'], ['+49 30/123456', '+49 172/2701234'], ['020-26541234/35', '98765 43210'], ['1800 123 4567', '011/23456789'], ['212 555 0100', '646/555-0101']])
			for (const between of [', ', ';', '\n', ' / ', '/']) expect(read('phone', pair.join(between)), between).toEqual(pair);
		expect(read('phone', '+49 30/123456 +49 172/2701234')).toEqual(['+49 30/123456', '+49 172/2701234']);
		expect(read('phone', '011/52470318/0461/3869')).toEqual(['011/52470318', '0461/3869']);
		expect(read('phone', '+912012345678,,123#, *121#, 98765 43210')).toEqual(['+912012345678,,123#, *121#', '98765 43210']);
		// What stood between two, or before one that's missing, stays on neither.
		for (const between of [' / ', '/ ', ' or ', ' and ', ' & ', ' - ', '- ', ' या ', ', or ', ' / - / ']) expect(read('phone', `9876543210${between}9123456780`), between).toEqual(['9876543210', '9123456780']);
		expect(read('phone', '98765 43210 or 91234 56780')).toEqual(['98765 43210', '91234 56780']);
		for (const text of ['98765 43210 /', '98765 43210 / -', '- 98765 43210']) expect(read('phone', text), text).toEqual(['98765 43210']);
		// These are one number each: a town's code, the last digits of other lines, an extension, a pass code after a pause. The last could be cut in two ways.
		for (const one of ['0172/270123', '+49 201/123456', '020-26541234/35', '91 9876 - 543210', '98765 43210 and Sons', '(212) 555 0100/0101/0102', '1800 200 0100/0101/0102', '+91 20 1234 5678;123', '+1 800 555 0100;1234567', '+1 800 555 0100,1234567', '0172/270123 0172/270124', '+912012345678,,12345678#', '+912012345678,,12345678', '+91 9876543210', '100']) expect(read('phone', one)).toEqual([one]);
		for (const between of [', ', ' or ']) expect(read('email', `a@example.com${between}b@example.com`), between).toEqual(['a@example.com', 'b@example.com']);
		expect(read('url', 'https://a.example/ or https://b.example/')).toEqual(['https://a.example/', 'https://b.example/']);
		expect(read('url', 'https://a.example/x,y\nb.example')).toEqual(['https://a.example/x,y', 'b.example']);
	});

	it('reads birthdays the way the table writes them, and never makes one up', () => {
		const now = { y: 2026, m: 12, d: 25 };
		const read = (texts: string[], order?: 'dmy' | 'mdy') => contactsFromTable(texts.map((text) => ['A', text]), [{ field: 'name' }, { field: 'birthday' }], texts.map((_, i) => i + 2), order, now);
		const birthdays = (texts: string[], order?: 'dmy' | 'mdy') => read(texts, order).contacts.map(({ birthday }) => birthday);
		expect(birthdays(['15/03/1984', '1984-03-15 00:00', 'Thu, 15 Mar 1984', '15/3/84', '1/2/26', '26/12/26', '15 March', "'--03-15", '29/02'])).toEqual(['1984-03-15', '1984-03-15', '1984-03-15', '1984-03-15', '2026-02-01', '1926-12-26', '--03-15', '--03-15', '--02-29']);
		// Outlook and Excel write a birthday that isn't there as a date.
		const none = read(['0/0/00', '1900-01-00', '00/00/0000', '-', 'N/A']);
		expect(none.contacts.map(({ birthday, notes }) => birthday + notes)).toEqual(['', '', '', '', '']);
		expect(none.unread).toEqual([]);
		const odd = read(['31/02/1984', 'soon', '1984']);
		expect(odd.contacts.map(({ birthday, notes }) => [birthday, notes])).toEqual([['', 'Birthday: 31/02/1984'], ['', 'Birthday: soon'], ['', 'Birthday: 1984']]);
		expect(odd.unread.map(({ row }) => row)).toEqual([2, 3, 4]);

		expect(read(['3/4/1984']).dates).toBe('unclear');
		expect([birthdays(['3/4/1984'], 'dmy'), birthdays(['3/4/1984'], 'mdy')]).toEqual([['1984-04-03'], ['1984-03-04']]);
		// Some rows one way and some the other: only what can't be misread counts.
		const mixed = read(['25/12/1984', '12/25/1984', '3/4/1984']);
		expect(mixed.contacts.map(({ birthday }) => birthday)).toEqual(['1984-12-25', '1984-12-25', '']);
		expect(mixed).toMatchObject({ dates: 'mixed', unread: [{ row: 4, text: '3/4/1984' }] });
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
			{ members: [0, 2, 4], likely: [0, 2], shared: ['phone', 'email'], identical: false }, { members: [1, 3], likely: [1, 3], shared: ['name'], identical: true }, { members: [5, 6], likely: [5, 6], shared: ['name'], identical: false }
		]);
	});

	const likely = (...names: string[]) => findDuplicateContacts(names.map((name) => make({ name, phones: [{ value: '020 2612 3456', type: 'work' }] })))[0]!.likely.map((i) => names[i]);

	it('doesn’t take everyone who shares a number for one person', () => {
		expect(likely('Asha Rao', 'Ravi Kumar', 'Meera Iyer')).toEqual([]);
		expect(likely('Asha Rao', 'Ravi Rao')).toEqual([]);
		expect(likely('Rao', 'Asha Rao')).toEqual([]);
		expect(likely('Ravi Kumar', 'Asha', 'Dr. Asha Rao')).toEqual(['Asha', 'Dr. Asha Rao']);
		expect(likely('P. Rao', 'Priya Rao')).toEqual(['P. Rao', 'Priya Rao']);
		// An initial or a number without a name that fits two people could be either.
		expect(likely('P. Rao', 'Priya Rao', 'Pradeep Rao')).toEqual([]);
		expect(likely('', 'Asha Rao', 'Ravi Kumar')).toEqual([]);
		// Titles, numbers and a few words make it someone or something else.
		for (const two of [['Mr Rao', 'Mrs Rao'], ['श्री वर्मा', 'श्रीमती वर्मा'], ['Dr. Rao', 'Mrs Rao'], ['Mr & Mrs Rao', 'Mr Rao'], ['Flat 101', 'Flat 102'], ['Ravi', 'Ravi wife'], ['रवि', 'रवि की पत्नी'], ['Ravi Rao', 'Ravi Rao Jr'], ['रवि', 'रवि ऑफ़िस']]) expect(likely(...two), two.join()).toEqual([]);
		for (const two of [['Anil & Anita Rao', 'Anil Rao'], ['Anil and Anita Rao', 'Anita Rao'], ['अनिल और अनिता राव', 'अनिल राव'], ['Ravi', 'Ravi Bhabhi'], ['Ravi Uncle', 'Ravi Aunty'], ['Ravi', 'Ravi Chachaji'], ['रवि', 'रवि चाचा']]) expect(likely(...two), two.join()).toEqual([]);
		for (const one of [['Shri Ravi Rao', 'Ravi Rao'], ['Dr. Anita Rao', 'Mrs Anita Rao'], ['Flat 101', 'flat 101'], ['Ravi wife', 'Ravi Wife'], ['Anil & Anita Rao', 'Anil and Anita Rao'], ['Ravi', 'Ravi ji']]) expect(likely(...one), one.join()).toEqual(one);
	});

	it('compares very long names without taking long', () => {
		const words = Array.from({ length: 1000 }, (_, i) => `w${i}`);
		const start = performance.now();
		expect(likely(...Array.from({ length: 50 }, (_, i) => [...words.slice(i * 20), ...words.slice(0, i * 20)].join(' ')))).toEqual([]);
		expect(performance.now() - start).toBeLessThan(5000);
	});

	it('never takes an email address or number for a name when merging', () => {
		const emails = [{ value: 'anita.sharma@example.com', type: 'work' }];
		const phones = [{ value: '+91 98765 43210', type: 'mobile' }];
		const anita = make({ name: 'Anita Sharma', emails, phones });
		for (const nameless of [make({ emails }), make({ name: emails[0]!.value, given: emails[0]!.value, emails }), make({ name: '098765 43210', phones })]) for (const list of [[anita, nameless], [nameless, anita]]) expect(mergeContacts(list).contact).toMatchObject({ name: 'Anita Sharma', given: '', notes: '' });
		expect(mergeContacts([make({ emails }), make({ emails })]).contact.name).toBe('');
		// The name in parts is a real one, even where the full name isn't.
		expect(mergeContacts([make({ emails }), make({ name: emails[0]!.value, given: 'Anita', family: 'Sharma', emails })]).contact).toMatchObject({ name: 'Anita Sharma', family: 'Sharma', notes: '' });
	});

	it('takes a job whole when merging', () => {
		const job = (company: string, department = '', title = '') => make({ name: 'A', company, department, title });
		expect(mergeContacts([job('Example Clinic'), job('City School', 'Science', 'Principal'), job('example clinic', '', 'Doctor')]).contact).toMatchObject({ company: 'Example Clinic', department: '', title: 'Doctor', notes: 'Company: City School\nDepartment: Science\nJob title: Principal' });
		expect(mergeContacts([job(''), job('City School', 'Science')]).contact).toMatchObject({ company: 'City School', department: 'Science', notes: '' });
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

	it('keeps extensions, labels and other addresses of the same site when merging', () => {
		const { contact } = mergeContacts([
			make({ name: 'A', phones: [{ value: '020 1234 5678', type: 'work' }, { value: '91234 56780', type: 'mobile' }], urls: [{ value: 'https://Example.com/Ab', type: 'other' }] }),
			make({ name: 'A', phones: [{ value: '+91 20 1234 5678 ext. 12', type: 'work' }, { value: '+91 20 1234 5678', type: 'Clinic' }, { value: '98765 43210 / 91234 56780', type: 'mobile' }], urls: [{ value: 'https://example.com/ab', type: 'other' }, { value: 'https://example.com/Ab/', type: 'other' }] })
		]);
		expect(contact.phones).toEqual([{ value: '+91 20 1234 5678', type: 'work' }, { value: '91234 56780', type: 'mobile' }, { value: '+91 20 1234 5678 ext. 12', type: 'work' }, { value: '98765 43210 / 91234 56780', type: 'mobile' }]);
		expect(contact.urls.map(({ value }) => value)).toEqual(['https://Example.com/Ab', 'https://example.com/ab']);
		expect(contact.notes).toBe('Phone (Clinic): +91 20 1234 5678');
	});
});

it('opens a contacts file exported as .csv with a windows charset', async () => {
	const { sheets } = await readBook(file('c.csv', 'text/csv', new Uint8Array(Buffer.from('Name;Phone\r\nZo\xeb;+31 6 1234\r\n', 'latin1'))));
	const table = tableOf(sheets[0]!);
	expect(contactsFromTable(table.rows.map((row) => row.map(cellText)), guessColumns(table.headers), table.numbers).contacts[0]).toMatchObject({ name: 'Zoë', phones: [{ value: '+31 6 1234' }] });
});
