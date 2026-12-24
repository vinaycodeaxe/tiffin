import { describe, expect, it } from 'vitest';
import { between, chatName, isPhone, ownName, readChat, withoutPhones, type ChatMessage, type ReadOptions } from '../src/lib/chat-export';

const show = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
const read = (lines: string[], options?: ReadOptions) => readChat(lines.join('\n'), options);
const brief = (m: ChatMessage) => [show(m.at), m.sender ?? '', m.text];

describe('WhatsApp exports', () => {
	it('reads an iPhone chat: seconds, notices, pictures, several lines and edits', () => {
		const chat = read([
			'[13/08/23, 9:41:05\u202fPM] Goa trip: \u200eMessages and calls are end-to-end encrypted. Only people in this chat can read them.',
			'[13/08/23, 9:41:20\u202fPM] ~\u00a0Meera: Tickets are booked!',
			'',
			'Two rooms: one upstairs',
			'\u200e[13/08/23, 9:42:00\u202fPM] Arjun: \u200e<attached: 00000004-PHOTO-2023-08-13-21-42-00.jpg>',
			'\u200e[13/08/23, 9:43:00\u202fPM] Arjun: \u200eimage omitted',
			'\u200e[13/08/23, 9:44:00\u202fPM] Arjun: Plan.pdf • \u200e2 pages \u200e<attached: 00000005-Plan.pdf>',
			'[13/08/23, 9:45:00\u202fPM] Meera: See you at 6 \u200e<This message was edited>',
			'[14/08/23, 12:05:00\u202fAM] Meera: \u200eYou deleted this message.',
			'[14/08/23, 12:06:00\u202fPM] Goa trip: \u200eMeera changed the group name to “Goa: day 1”'
		]);
		expect(chat.messages.map(brief)).toEqual([
			['2023-08-13 21:41', '', 'Messages and calls are end-to-end encrypted. Only people in this chat can read them.'],
			['2023-08-13 21:41', 'Meera', 'Tickets are booked!\n\nTwo rooms: one upstairs'],
			['2023-08-13 21:42', 'Arjun', ''],
			['2023-08-13 21:43', 'Arjun', ''],
			['2023-08-13 21:44', 'Arjun', 'Plan.pdf • 2 pages'],
			['2023-08-13 21:45', 'Meera', 'See you at 6'],
			['2023-08-14 00:05', 'Meera', 'You deleted this message.'],
			['2023-08-14 12:06', '', 'Meera changed the group name to “Goa: day 1”']
		]);
		expect(chat.messages.map((m) => m.media ?? m.edited)).toEqual([
			undefined, undefined, { kind: 'photo', name: '00000004-PHOTO-2023-08-13-21-42-00.jpg' }, { kind: 'photo' }, { kind: 'document', name: '00000005-Plan.pdf' }, true, undefined, undefined
		]);
		expect(chat.senders).toEqual([{ name: 'Meera', count: 3 }, { name: 'Arjun', count: 3 }]);
		expect(chat).toMatchObject({ order: 'dmy', unsure: false });
	});

	it('reads an Android chat: notices without a name, captions, and names with a colon in them', () => {
		const chat = read([
			'12/08/2023, 21:41 - Messages and calls are end-to-end encrypted. Tap to learn more.',
			'12/08/2023, 21:41 - Meera created group "Trip: Goa"',
			'13/08/2023, 09:05 - Meera: IMG-20230813-WA0001.jpg (file attached)',
			'The view from here',
			'13/08/2023, 09:06 - +91 98765 43210: <Media omitted>',
			'13/08/2023, 09:07 - Meera: I omitted the photo of the bill (sorry)',
			'13/08/2023, 09:08 - +91 98765 43210 left',
			'13/08/2023, 09:09 - Meera: notes.txt (file attached)',
			'13/08/2023, 09:10 - Meera: '
		]);
		expect(chat.messages.map(brief)).toEqual([
			['2023-08-12 21:41', '', 'Messages and calls are end-to-end encrypted. Tap to learn more.'],
			['2023-08-12 21:41', '', 'Meera created group "Trip: Goa"'],
			['2023-08-13 09:05', 'Meera', 'The view from here'],
			['2023-08-13 09:06', '+91 98765 43210', ''],
			['2023-08-13 09:07', 'Meera', 'I omitted the photo of the bill (sorry)'],
			['2023-08-13 09:08', '', '+91 98765 43210 left'],
			['2023-08-13 09:09', 'Meera', ''],
			['2023-08-13 09:10', 'Meera', '']
		]);
		expect(chat.messages.map((m) => m.media?.kind)).toEqual([undefined, undefined, 'photo', 'media', undefined, undefined, 'document', undefined]);
	});

	it('reads what iPhones exported before 2018, without brackets', () => {
		const chat = read([
			'12/08/17, 9:41:05 PM: Messages to this group are now secured with end-to-end encryption.',
			'12/08/17, 9:41:20 PM: Meera created group “Trip: Goa”',
			'13/08/17, 9:05:00 AM: Meera: \u200e2017-08-13-PHOTO-00000012.jpg <\u200eattached>',
			'13/08/17, 9:05:30 AM: Arjun: Lunch: at two?',
			'or later',
			'13/08/17, 9:06:00 AM: Arjun: < attached: 00000013-PHOTO-2017-08-13-09-06-00.jpg >'
		]);
		expect(chat.messages.map(brief)).toEqual([
			['2017-08-12 21:41', '', 'Messages to this group are now secured with end-to-end encryption.'],
			['2017-08-12 21:41', '', 'Meera created group “Trip: Goa”'],
			['2017-08-13 09:05', 'Meera', ''],
			['2017-08-13 09:05', 'Arjun', 'Lunch: at two?\nor later'],
			['2017-08-13 09:06', 'Arjun', '']
		]);
		expect(chat.messages.flatMap((m) => m.media?.name ?? [])).toEqual(['2017-08-13-PHOTO-00000012.jpg', '00000013-PHOTO-2017-08-13-09-06-00.jpg']);
		expect(chat.order).toBe('dmy');
	});

	it.each([
		['English (India)', '13/08/23, 9:41 pm - Meera: hi'],
		['English (US)', '8/13/23, 9:41\u202fPM - Meera: hi'],
		['German', '13.08.23, 21:41 - Meera: hi'],
		['French', '13/08/2023 à 21:41 - Meera: hi'],
		['Spanish', '13/8/23 9:41\u00a0p.\u00a0m. - Meera: hi'],
		['Dutch', '13-08-2023 21:41 - Meera: hi'],
		['Finnish', '13.8.2023 klo 21.41 - Meera: hi'],
		['Hindi digits', '१३/०८/२३, ९:४१ अपराह्न - Meera: hi'],
		['Marathi', '13/08/23, 9:41 म.उ. - Meera: hi'],
		['Tamil', '13/8/23, பிற்பகல் 9:41 - Meera: hi'],
		['Urdu', '13/8/23، 9:41 PM - Meera: hi'],
		['Persian digits', '۱۳/۸/۲۳، ۹:۴۱ PM - Meera: hi'],
		['Arabic, iPhone', '[١٣\u200f/٨\u200f/٢٠٢٣، ٩:٤١:٠٥ م] Meera: hi'],
		['Bulgarian', '13.08.23 г., 21:41 - Meera: hi'],
		['French (Canada)', '2023-08-13 21 h 41 - Meera: hi'],
		['French (Canada), iPhone', '[2023-08-13 21 h 41 min 5 s] Meera: hi'],
		['Vietnamese', '21:41, 13/08/2023 - Meera: hi'],
		['Vietnamese, iPhone', '[21:41:05 13/8/23] Meera: hi'],
		['Japanese', '2023/08/13 21:41 - Meera: hi'],
		['Chinese, iPhone', '[2023/8/13 下午9:41:05] Meera: hi'],
		['Korean', '2023. 8. 13. 오후 9:41 - Meera: hi'],
		['Korean, two digits', '23. 8. 13. 오후 9:41 - Meera: hi'],
		['Swedish, iPhone', '[2023-08-13, 21:41:05] Meera: hi'],
		['Turkish', '13.08.2023 21:41 - Meera: hi'],
		['Thai year', '13/8/2566 21:41 - Meera: hi'],
		['a long dash', '13/08/2023, 21:41 – Meera: hi']
	])('reads dates written in %s', (_, line) => {
		expect(read([line]).messages.map(brief)).toEqual([['2023-08-13 21:41', 'Meera', 'hi']]);
	});

	it('knows an edited message from one that ends in angle brackets', () => {
		const chat = read([
			'13/08/23, 10:00 - Asha: Six it is <This message was edited>',
			'13/08/23, 10:01 - Asha: Um seis \u200e<Diese Nachricht wurde bearbeitet.>',
			'13/08/23, 10:02 - Asha: Use <div contenteditable>',
			'13/08/23, 10:03 - Asha: Me <asha@example.com>'
		]);
		expect(chat.messages.map((m) => [m.text, !!m.edited])).toEqual([['Six it is', true], ['Um seis', true], ['Use <div contenteditable>', false], ['Me <asha@example.com>', false]]);
	});

	it('says who deleted a message or sent a place, in other languages too', () => {
		const chat = read([
			'[13.08.23, 10:00:00] Radtour: \u200eNachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.',
			'[13.08.23, 10:01:00] Jan: Los geht’s',
			'[13.08.23, 10:02:00] Jan: \u200eDiese Nachricht wurde gelöscht.',
			'[13.08.23, 10:03:00] Jan: \u200eStandort: https://maps.google.com/?q=1,2',
			'[13.08.23, 10:04:00] Jan: \u200eJan hat Eva entfernt'
		]);
		expect(chat.messages.map((m) => m.sender)).toEqual([undefined, 'Jan', 'Jan', 'Jan', undefined]);
	});

	it.each(['\n', ' '])('reads a message with a very long gap in it at once: %j', (gap) => {
		const start = performance.now();
		expect(read([`13/08/23, 10:00 - Asha: a${gap.repeat(60_000)}b`]).messages[0]!.text).toHaveLength(60_002);
		expect(performance.now() - start).toBeLessThan(2000);
	});

	it('knows noon from midnight', () => {
		expect(read(['13/08/23, 12:05 am - A: x', '13/08/23, 12:05 pm - A: x', '13/08/23, 0:07 - A: x', '13/08/23, 24:07 - A: x']).messages.map((m) => show(m.at).slice(11))).toEqual(['00:05', '12:05', '00:07', '00:07']);
	});

	it.each<[string, string[], ReadOptions, { order: string; unsure: boolean }]>([
		['a day above 12', ['5/6/23, 10:00 - A: x', '13/6/23, 10:00 - A: x'], {}, { order: 'dmy', unsure: false }],
		['a day above 12, American', ['5/6/23, 10:00 - A: x', '5/13/23, 10:00 - A: x'], {}, { order: 'mdy', unsure: false }],
		['which reading is in order', ['11/1/23, 10:00 - A: x', '12/1/23, 10:00 - A: x', '1/2/23, 10:00 - A: x'], {}, { order: 'dmy', unsure: false }],
		['which reading is in order, American', ['1/11/23, 10:00 - A: x', '1/12/23, 10:00 - A: x', '2/1/23, 10:00 - A: x'], {}, { order: 'mdy', unsure: false }],
		['the date in a file name', ['8/7/23, 10:00 - A: IMG-20230807-WA0001.jpg (file attached)'], {}, { order: 'mdy', unsure: false }],
		['days in a row', ['1/2/23, 10:00 - A: x', '2/2/23, 10:00 - A: x', '3/2/23, 10:00 - A: x'], {}, { order: 'dmy', unsure: true }],
		['the American way of writing the time', ['8/7/23, 10:00 AM - A: x'], {}, { order: 'mdy', unsure: true }],
		['the Indian way of writing the time', ['08/07/23, 10:00 am - A: x'], {}, { order: 'dmy', unsure: true }],
		['the region', ['8/7/23, 10:00 - A: x'], { locale: 'en-US' }, { order: 'mdy', unsure: true }],
		['the region, elsewhere', ['8/7/23, 10:00 - A: x'], { locale: 'en-IN' }, { order: 'dmy', unsure: true }],
		['what the visitor says', ['8/7/23, 10:00 - A: x'], { order: 'mdy' }, { order: 'mdy', unsure: false }]
	])('tells day from month by %s', (_, lines, options, expected) => {
		expect(read(lines, options)).toMatchObject(expected);
	});

	it('keeps lines that only look like a date with the message they’re in', () => {
		const chat = read(['13/08/23, 10:00 - A: Copied:', '99/99/99, 10:00 - B: not a date', 'and more', '[13/08/23, 10:01:00] C: another app’s line', '14/08/23, 10:00 - A: done']);
		expect(chat.messages.map((m) => m.text)).toEqual(['Copied:\n99/99/99, 10:00 - B: not a date\nand more\n[13/08/23, 10:01:00] C: another app’s line', 'done']);
	});

	it.each([['', 'nothing'], ['Shopping list\nmilk\n12/08/23', 'other text'], ['\u0000\u0001\u0002\uffff', 'binary data']])('refuses %j: %s', (text) => {
		expect(() => readChat(text)).toThrow('No WhatsApp messages found');
	});

	it('keeps emoji, joined letters and direction-dependent text whole', () => {
		const text = 'क्‍ष 👨‍👩‍👧 नमस्ते שלום';
		expect(read([`13/08/23, 10:00 - Asha: ${text}`]).messages[0]!.text).toBe(text);
	});

	it('reads 40,000 messages in a moment', { timeout: 30_000 }, () => {
		const lines = Array.from({ length: 40_000 }, (_, i) => `${(i % 28) + 1}/${(Math.floor(i / 28) % 12) + 1}/${2015 + (Math.floor(i / 336) % 9)}, 10:00 - ${i % 3 ? 'Meera' : 'आशा'}: Message ${i} नमस्ते`);
		const start = performance.now();
		expect(read(lines).messages).toHaveLength(40_000);
		expect(performance.now() - start).toBeLessThan(15_000);
	});
});

describe('who and what to show', () => {
	const chat = read(['13/08/23, 10:00 - Meera Iyer: Call +91 98765 43210 or 080-2345-6789', '13/08/23, 10:01 - +91 98765 43210: Hi @919123456780', '14/08/23, 10:02 - +91 91234 56780: Room 204, Rs 12,500', '15/08/23, 10:03 - +91 98765 43210 left']);

	it('replaces phone numbers with people, the same one everywhere', () => {
		const { chat: hidden, clean } = withoutPhones(chat, (n) => `Person ${n}`, '[number]');
		expect(['+91 98765 43210', '+1 (202) 555-0123', 'Contact +919123456780.vcf', 'Goa 2023'].map(clean)).toEqual(['Person 1', '[number]', 'Contact Person 2.vcf', 'Goa 2023']);
		expect(hidden.senders.map((s) => s.name)).toEqual(['Meera Iyer', 'Person 1', 'Person 2']);
		expect(hidden.messages.map((m) => m.text)).toEqual(['Call Person 1 or [number]', 'Hi Person 2', 'Room 204, Rs 12,500', 'Person 1 left']);
		expect(JSON.stringify(hidden)).not.toMatch(/98765|91234|2345/);
		expect(isPhone('Room 204')).toBe(false);
	});

	it.each([
		['Ravi-9876543210', 'Ravi-#'], ['9876543210- Ravi', '#- Ravi'], ['_9876543210_', '_#_'], ['call9876543210', 'call#'],
		['+91 98765 43210\n560001 Bangalore', 'Person 1\n560001 Bangalore'], ['23456789\n23456780', '#\n#'], ['98765 43210 91234 56780', '#'],
		['९८७६५४३२१०', '#'], ['٩٨٧٦٥٤٣٢١٠', '#'], ['𝟗𝟖𝟕𝟔𝟓𝟒𝟑𝟐𝟏𝟎', '#'], ['9️⃣8️⃣7️⃣6️⃣5️⃣4️⃣3️⃣2️⃣1️⃣0️⃣ ok', '# ok'],
		['+1 (202) 555‑0123', '#'], ['Office: (+91) 80-2345-6789', 'Office: #'], ['(98765) 43210', '#'], ['Ravi (9876543210)', 'Ravi (#)'], ['0091\u00a098765\u00a043210', '#'],
		['555-0123', '#'], ['9 8 7 6 5 4 3 2 1 0', '#'], ['98765 - 43210', '#'], ['https://wa.me/919876543210', 'https://wa.me/Person 1'], ['9876543210@ybl', '#@ybl'],
		['Hi @919876543210!', 'Hi Person 1!'], ['UPI ref 412345678901234567', 'UPI ref #'], ['Rs 9876543210', 'Rs #']
	])('leaves nothing to call in %j', (text, left) => {
		expect(withoutPhones(chat, (n) => `Person ${n}`, '#').clean(text)).toBe(left);
	});

	it('gives people whose number is written with special dashes or digits a name too', () => {
		const other = read(['13/08/23, 10:00 - +1 (202) 555‑0123: x', '13/08/23, 10:01 - ٩٨٧٦٥٤٣٢١٠: y']);
		expect(withoutPhones(other, (n) => `Person ${n}`, '#').chat.senders.map((s) => s.name)).toEqual(['Person 1', 'Person 2']);
	});

	it.each([
		'Rs 12,500', '₹1500000', 'Rs. 2500000.50', '560001', '2024-01-31', '13-08-2023 14:30', '13.08.2023 18.30', '10:30 2023-08-13', '13-08-2023 - 15-08-2023',
		'10-12, 14-16', '18:30-19:30', 'IMG-20230812-WA0001.jpg'
	])('keeps %j', (text) => {
		expect(withoutPhones(chat, (n) => `Person ${n}`, '#').clean(text)).toBe(text);
	});

	it('takes a range of days, open at either end', () => {
		const days = (from: string, to: string) => between(chat.messages, from, to).map((m) => show(m.at).slice(8, 10));
		expect(days('2023-08-14', '2023-08-14')).toEqual(['14']);
		expect(days('', '2023-08-14')).toEqual(['13', '13', '14']);
		expect(days('2023-08-15', '')).toEqual(['15']);
		expect(days('2023-09-01', '')).toEqual([]);
	});

	it.each([
		['WhatsApp Chat with Meera Iyer.txt', 'Meera Iyer'], ['WhatsApp Chat - Goa trip.zip', 'Goa trip'], ['Chat de WhatsApp con Ana.txt', 'Ana'], ['WhatsApp-Chat mit Jan (2).zip', 'Jan'], ['_chat.txt', ''], ['notes.txt', 'notes']
	])('names the chat in %s', (file, name) => expect(chatName(file)).toBe(name));

	it('knows whose side is whose in a chat between two', () => {
		const two = read(['13/08/23, 10:00 - Meera Iyer: x', '13/08/23, 10:01 - Dev: y']);
		expect(ownName(two, 'WhatsApp Chat with Meera Iyer.txt')).toBe('Dev');
		expect(ownName(two, '_chat.txt')).toBeUndefined();
		expect(ownName(chat, 'WhatsApp Chat with Meera Iyer.txt')).toBeUndefined();
		expect(ownName(read(['13/08/23, 10:00 - A: x', '13/08/23, 10:01 - You: y', '13/08/23, 10:01 - C: z']), 'x.txt')).toBe('You');
	});
});
