import { describe, expect, it } from 'vitest';
import { CFB } from 'xlsx';
import { attachmentName, encodeHeader, readEmail, toEml, type EmailMessage } from '../src/lib/email';
import { emailPdf } from '../src/lib/email-pdf';
import { blocksFromHtml, blocksFromText, blocksToText, elsewhere, emailBlocks, emailText, otherReplies, sentText } from '../src/lib/email-text';
import { readRtf, unpackRtf } from '../src/lib/rtf-body';
import { ctx, file, pdfLines } from './helpers';
import { msg, wide } from './make-files';

const eml = (lines: (string | string[])[], name = 'mail.eml') => readEmail(file(name, 'message/rfc822', lines.flat().join('\r\n')));
const base64 = (text: string | Uint8Array) => Buffer.from(text).toString('base64');
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const FULL = [
	'From: =?utf-8?B?4KSF4KSo4KWA4KSk4KS+?= <anita@example.com>',
	'To: Team: Ravi <ravi@example.com>, meera@example.com;, "Khan, A" <khan@example.com>',
	'Cc: =?windows-1252?Q?Zo=EB?= <zoe@example.com>',
	'Subject: =?utf-8?Q?=E0=A4=AC=E0=A4=BF=E0=A4=B2?= for March',
	'Date: Sat, 15 Mar 2025 14:30:00 +0530',
	'Message-ID: <m1@example.com>',
	'MIME-Version: 1.0',
	'Content-Type: multipart/mixed; boundary="mix"', '',
	'--mix', 'Content-Type: multipart/related; boundary="rel"', '',
	'--rel', 'Content-Type: multipart/alternative; boundary="alt"', '',
	'--alt', 'Content-Type: text/plain; charset=windows-1252', 'Content-Transfer-Encoding: quoted-printable', '', 'Caf=E9 bill =96 see file', '',
	'--alt', 'Content-Type: text/html; charset=utf-8', '', '<p>Bill</p><img src="cid:logo@x"><img src="https://track.example/p.gif">', '--alt--',
	'--rel', 'Content-Type: image/png', 'Content-ID: <logo@x>', 'Content-Transfer-Encoding: base64', '', base64(PNG), '--rel--',
	'--mix', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename*=utf-8\'\'%E0%A4%AC%E0%A4%BF%E0%A4%B2.pdf', 'Content-Transfer-Encoding: base64', '', base64('%PDF-1.7'),
	'--mix', 'Content-Type: message/rfc822', '', 'From: b@example.com', 'Subject: =?utf-8?Q?Old_=E2=82=B9?= note', 'X-Mailer: test', '', 'inner body', '--mix--', ''
];

describe('.eml', () => {
	it('reads people, dates, bodies in their own charsets, inline pictures and attached files', async () => {
		const mail = await eml(FULL);
		expect(mail).toMatchObject({
			format: 'eml', subject: 'बिल for March', date: '2025-03-15T09:00:00.000Z',
			from: [{ name: 'अनीता', address: 'anita@example.com' }], cc: [{ name: 'Zoë', address: 'zoe@example.com' }],
			to: [{ name: 'Ravi', address: 'ravi@example.com' }, { name: '', address: 'meera@example.com' }, { name: 'Khan, A', address: 'khan@example.com' }]
		});
		expect(mail.text.trim()).toBe('Café bill – see file');
		expect(mail.attachments.map((a) => [a.name, a.type, a.inline, a.message])).toEqual([
			['attachment-1.png', 'image/png', true, false], ['बिल.pdf', 'application/pdf', false, false], ['Old ₹ note.eml', 'message/rfc822', false, true]
		]);
		expect(new Uint8Array(await mail.attachments[0]!.blob.arrayBuffer())).toEqual(PNG);
		const inner = await readEmail({ name: 'x.eml', type: '', blob: mail.attachments[2]!.blob });
		expect([inner.subject, inner.text.trim(), inner.from[0]!.address]).toEqual(['Old ₹ note', 'inner body', 'b@example.com']);
	});

	it('reads Apple Mail files and says when the body is sealed', async () => {
		const plain = 'From: a@example.com\nSubject: Hi\n\nBody here\n';
		expect((await readEmail(file('1.emlx', '', `${plain.length}\n${plain}<?xml version="1.0"?><plist/>`))).text.trim()).toBe('Body here');
		const sealed = (type: string, name: string) => eml(['From: a@example.com', 'Subject: s', `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', base64('secret')]);
		expect((await sealed('application/pkcs7-mime; smime-type=enveloped-data', 'smime.p7m')).sealed).toBe('encrypted');
		expect((await sealed('application/ms-tnef', 'winmail.dat')).sealed).toBe('winmail');
		// Signed but not encrypted: any app can open it.
		const signed = Uint8Array.from([0x30, 0x80, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 7, 2, 0xa0, 0x80]);
		expect((await eml(['From: a@example.com', 'Content-Type: application/pkcs7-mime; name=smime.p7m', 'Content-Transfer-Encoding: base64', '', base64(signed)])).sealed).toBe('wrapped');
	});

	it('finds the message behind a byte order mark, a mailbox line or blank lines', async () => {
		const plain = 'From: a@example.com\r\nSubject: Bill\r\nContent-Type: multipart/mixed; boundary="m"\r\n\r\n--m\r\nContent-Disposition: attachment; filename="bill.pdf"\r\n\r\nx\r\n--m--\r\n';
		for (const before of ['\ufeff', '>From a@example.com Thu Mar 12 18:20:00 2026\r\n', '\r\n\r\n', '\ufeffFrom - Thu Mar 12 18:20:00 2026\n']) {
			const mail = await eml([before + plain]);
			expect([mail.subject, mail.from[0]?.address, mail.attachments[0]?.name], JSON.stringify(before)).toEqual(['Bill', 'a@example.com', 'bill.pdf']);
		}
		// With a space before the colon it's a header, if an odd one, and not a mailbox line.
		expect((await eml(['From : a@example.com', 'Subject: Hi', '', 'x'])).headers).toHaveLength(2);
	});

	it('names every author, and the account that sent it when that is someone else', async () => {
		const mail = await eml(['From: Asha <asha@example.com>, ravi@example.com', 'Sender: Office <office@example.com>', 'Subject: x', '', 'x']);
		expect(mail.from.map((author) => author.address)).toEqual(['asha@example.com', 'ravi@example.com']);
		expect(mail.sender).toEqual([{ name: 'Office', address: 'office@example.com' }]);
		expect((await eml(['From: asha@example.com', 'Sender: Asha <ASHA@example.com>', 'Subject: x', '', 'x'])).sender).toEqual([]);
	});

	it('has no words that would be shown backwards', async () => {
		const turned = `=?utf-8?B?${base64('\u202emoc.lapyap')}?=`;
		const mail = await eml([`From: ${turned} <a@example.com>`, `Subject: ${turned}`, `X-Note: \u202dmoc.lapyap`, 'Content-Type: text/plain; charset=utf-8', '', 'Go to \u202emoc.lapyap']);
		expect([mail.subject, mail.from[0]!.name, mail.text.trim()]).toEqual(['moc.lapyap', 'moc.lapyap', 'Go to moc.lapyap']);
		expect(JSON.stringify([mail, blocksFromHtml('<p>&#8238;moc.lapyap&#x202D; <a href="https://evil.example/\u202emoc">x</a></p>')])).not.toMatch(/[\u202d\u202e]/);
	});

	it('refuses files that are not email, and messages built to exhaust the reader', async () => {
		await expect(readEmail(file('empty.eml', '', ''))).rejects.toThrow(/is empty/);
		for (const text of ['id,name\n1,x', '<html><body>From: me</body></html>', '{"from": "x"}', 'just a note\nwith lines', 'From here: on\nnothing', '\0\0\0'])
			await expect(readEmail(file('x.eml', '', text)), text).rejects.toThrow(/isn’t an email/);
		const deep = Array.from({ length: 150 }, (_, i) => [`Content-Type: multipart/mixed; boundary="b${i}"`, '', `--b${i}`]).flat();
		await expect(eml(['From: a@example.com', ...deep])).rejects.toThrow(/too complex/);
	});
});

describe('attachment names', () => {
	it('cannot point elsewhere, hide their type or collide', async () => {
		expect(attachmentName('../../.ssh/config', '', 0)).toBe('config');
		expect(attachmentName('C:\\Users\\x\\a:b?.txt', '', 0)).toBe('a_b_.txt');
		expect(attachmentName('invoice\u202Efdp.exe', '', 0)).toBe('invoice_fdp.exe');
		expect(attachmentName('pay\u200bslip.pdf', '', 0)).toBe('payslip.pdf');
		expect(attachmentName(null, 'image/jpeg', 2)).toBe('attachment-3.jpg');
		expect(attachmentName('.htaccess', '', 0)).toBe('_htaccess');
		expect(attachmentName(`${'n'.repeat(400)}.docx`, '', 0)).toMatch(/^n{110}\.docx$/);
		const part = (name: string) => ['--m', 'Content-Type: application/octet-stream', `Content-Disposition: attachment; filename="${name}"`, '', 'x'];
		const mail = await eml(['From: a@example.com', 'Content-Type: multipart/mixed; boundary="m"', '', ...part('a.txt'), ...part('A.txt'), ...part('report.pdf.js'), ...part('page.html'), '--m--']);
		expect(mail.attachments.map((a) => [a.name, a.runs])).toEqual([['a.txt', false], ['A (2).txt', false], ['report.pdf.js', true], ['page.html', true]]);
		const scans = await eml(['From: a@example.com', 'Content-Type: multipart/mixed; boundary="m"', '', ...part('scan.pdf'), ...part('scan (2).pdf'), ...part('scan.pdf'), '--m--']);
		expect(scans.attachments.map((a) => a.name)).toEqual(['scan.pdf', 'scan (2).pdf', 'scan (3).pdf']);
	});

	it('are never cut inside a letter', async () => {
		expect(attachmentName(`${'n'.repeat(109)}😀😀😀😀😀😀.txt`, '', 0)).toBe(`${'n'.repeat(109)}.txt`);
		// A subject that long names the file of a message inside a message, which then has to fit in a header.
		const mail = await open(msg({ '0037001F': 'o', '1000001F': 'x' }, { nested: { '0037001F': `${'x'.repeat(79)}😀`, '1000001F': 'y' } }));
		expect(await (await toEml(mail)).text()).toContain('filename="xxx');
	});

	it('leave out a picture of the body, but not a file that the body only mentions', async () => {
		const file = (id: string, type: string) => ['--m', `Content-Type: ${type}`, `Content-ID: <${id}>`, '', 'x'];
		const mail = await eml(['From: a@example.com', 'Content-Type: multipart/related; boundary="m"', '', '--m', 'Content-Type: text/html', '', '<img src="cid:logo"><a href="cid:contract">contract.pdf</a>', ...file('logo', 'image/png'), ...file('contract', 'application/pdf'), '--m--']);
		expect(mail.attachments.map((a) => [a.type, a.inline])).toEqual([['image/png', true], ['application/pdf', false]]);
	});
});

const open = (bytes: Uint8Array, name = 'mail.msg') => readEmail(file(name, '', bytes.slice()));

/** An uncompressed RTF body, as [MS-OXRTFCP] allows. */
function packed(rtf: string) {
	const out = new Uint8Array(16 + rtf.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, rtf.length + 12, true);
	view.setUint32(4, rtf.length, true);
	view.setUint32(8, 0x414c454d, true);
	out.set(Buffer.from(rtf, 'latin1'), 16);
	return out;
}

describe('.msg', () => {
	const sent = BigInt(Date.UTC(2025, 2, 15, 9) + 11_644_473_600_000) * 10_000n;

	it('reads people, times, HTML, files and a message inside the message', async () => {
		const mail = await open(msg({
			'0037001F': 'बिल for March', '1000001F': 'Plain body', '10130102': new Uint8Array(Buffer.from('<p>नमस्ते</p><img src="cid:pic%40x">')), '3FDE0003': 65_001,
			'0C1A001F': 'Asha', '0C1F001F': '/O=EXAMPLE/CN=ASHA', '5D01001F': 'asha@example.com', '00390040': sent, '001A001F': 'IPM.Note'
		}, {
			recipients: [{ '3001001F': "'ravi@example.com'", '39FE001F': 'ravi@example.com', '0C150003': 1 }, { '3001001F': 'Meera', '3003001F': '/O=EXAMPLE/CN=M', '0C150003': 2 }],
			attachments: [{ '3707001F': 'long name.csv', '3704001F': 'LONGNA~1.CSV', '37010102': new Uint8Array(9000).fill(65), '37050003': 1 }, { '3707001F': 'pic.png', '3712001F': 'pic@x', '370E001F': 'image/png', '37010102': PNG }],
			nested: { '0037001F': 'Inner', '1000001F': 'inner text', '0C1A001F': 'Bo', '5D01001F': 'bo@example.com' }
		}));
		expect(mail).toMatchObject({
			format: 'msg', subject: 'बिल for March', text: 'Plain body', date: '2025-03-15T09:00:00.000Z', from: [{ name: 'Asha', address: 'asha@example.com' }],
			to: [{ name: '', address: 'ravi@example.com' }], cc: [{ name: 'Meera', address: '' }]
		});
		expect(mail.unsafeHtml).toContain('नमस्ते');
		expect(mail.attachments.map((a) => [a.name, a.type, a.blob.size, a.inline])).toEqual([
			['long name.csv', 'text/csv', 9000, false], ['pic.png', 'image/png', 11, true], ['Inner.eml', 'message/rfc822', expect.any(Number), false]
		]);
		const inner = await readEmail({ name: 'Inner.eml', type: '', blob: mail.attachments[2]!.blob });
		expect([inner.subject, inner.text.trim(), inner.from]).toEqual(['Inner', 'inner text', [{ name: 'Bo', address: 'bo@example.com' }]]);
	});

	it('decodes old messages by their code page or language, not the internet charset', async () => {
		const sjis = '\x93\xfa\x96\x7b\x8c\xea';
		expect((await open(msg({ '0037001E': sjis, '1000001E': 'x', '3FF10003': 1041, '3FDE0003': 50_220 }))).subject).toBe('日本語');
		expect((await open(msg({ '0037001E': '\xcf\xf0\xe8\xe2\xe5\xf2', '1000001E': 'x', '3FFD0003': 1251 }))).subject).toBe('Привет');
		expect((await open(msg({ '0037001E': 'Zo\xeb', '1000001E': 'x' }))).subject).toBe('Zoë');
	});

	it('takes the HTML back out of an RTF body', async () => {
		const rtf = String.raw`{\rtf1\ansi\ansicpg1252\fromhtml1 \deff0{\fonttbl{\f0 Arial;}{\f1\fcharset128 MS Gothic;}}{\*\generator X;}{\*\htmltag64 <p>}\htmlrtf \par \htmlrtf0 Caf\'e9 \u8377?100 {\f1 \'93\'fa}{\*\htmltag84 <b>}bold{\*\htmltag92 </b>}{\*\htmltag244 &amp;}\htmlrtf {hidden}\htmlrtf0\{ok\}{\*\htmltag72 </p>}}`;
		const mail = await open(msg({ '0037001F': 'r', '1000001F': 'plain', '10090102': packed(rtf) }));
		expect(mail.unsafeHtml).toBe('<p>Café ₹100 日<b>bold</b>&amp;{ok}</p>');
		expect(readRtf(new Uint8Array(Buffer.from('{\\rtf1\\ansi\\fromtext one\\par two\\par}')))).toEqual({ text: 'one\r\ntwo' });
	});

	it('unpacks compressed RTF as specified, and gives up cleanly on rubbish', () => {
		// The worked example in [MS-OXRTFCP] 4.1.1.
		const example = '2d0000002b0000004c5a4675f1c5c7a703000a00726370673132354232 0af32068656c090020627705b06c647d0a800fa0'.replace(/ /g, '');
		expect(Buffer.from(unpackRtf(new Uint8Array(Buffer.from(example, 'hex')))!).toString('latin1')).toBe('{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n');
		expect(unpackRtf(new Uint8Array(40))).toBeNull();
		expect(readRtf(new Uint8Array(40))).toBeNull();
	});

	it('says who wrote it, and which account sent it when that is another one', async () => {
		const committee = { '0C1A001F': 'Committee', '0C1F001F': 'committee@groups.example' };
		const asha = [{ name: 'Asha Rao', address: 'asha@example.com' }];
		const group = [{ name: 'Committee', address: 'committee@groups.example' }];
		expect(await open(msg({ '0037001F': 's', ...committee, '0042001F': 'Asha Rao', '0065001F': 'asha@example.com' }))).toMatchObject({ from: asha, sender: group });
		expect(await open(msg({ '0037001F': 's', ...committee, '007D001F': 'From: Asha Rao <asha@example.com>\r\nSender: committee@groups.example\r\n' }))).toMatchObject({ from: asha, sender: group });
		// Inside a company, addresses can be of no use, and only one of the two may have a real one.
		expect(await open(msg({ '0037001F': 's', '0042001F': 'Asha Rao', '0065001F': '/O=X/CN=ASHA', '0C1A001F': 'Asha Rao', '5D01001F': 'asha@example.com' }))).toMatchObject({ from: asha, sender: [] });
	});

	it('says which attachments it leaves out, in an .eml copy too', async () => {
		const linked = { '3707001F': 'contract.docx', '37050003': 7, '370D001F': 'https://files.example/contract.docx' };
		const deep = Array.from({ length: 12 }, (_, i) => ({ '0037001F': `Level ${i + 1}`, '1000001F': 'x' }));
		let mail = await open(msg({ '0037001F': 'Top', '1000001F': 'x' }, { attachments: [linked], nested: deep }));
		expect(mail.missing).toEqual([{ name: 'contract.docx', address: 'https://files.example/contract.docx' }]);
		expect(emailText(mail)).toContain('Not included: contract.docx (https://files.example/contract.docx)\n');
		const names: string[][] = [];
		for (let next = mail.attachments[0]; next; next = mail.attachments.find((a) => a.message)) {
			mail = await readEmail({ name: 'x.eml', type: '', blob: next.blob });
			names.push(mail.attachments.map((a) => a.name));
		}
		expect(names).toHaveLength(10);
		expect(names.at(-1)).toEqual(['not-included.txt']);
		expect(await mail.attachments[0]!.blob.text()).toContain('Level 11.eml');
	});

	it('doesn’t call a signed message encrypted, and can open what is in it', async () => {
		const inside = ['Content-Type: multipart/signed; protocol="application/pkcs7-signature"; boundary="s"', '', '--s', 'Content-Type: text/plain', '', 'Signed words', '--s', 'Content-Type: application/pkcs7-signature; name="smime.p7s"', 'Content-Transfer-Encoding: base64', '', base64('seal'), '--s--', ''].join('\r\n');
		const outlook = (data: string) => open(msg({ '0037001F': 's', '001A001F': 'IPM.Note.SMIME.MultipartSigned' }, { attachments: [{ '3707001F': 'smime.p7m', '370E001F': 'multipart/signed', '37010102': new TextEncoder().encode(data) }] }));
		const mail = await outlook(inside);
		expect(mail).toMatchObject({ sealed: 'wrapped', attachments: [{ name: 'smime.p7m', message: true }] });
		expect(await readEmail(mail.attachments[0]!)).toMatchObject({ text: expect.stringContaining('Signed words') as string, sealed: 'signed' });
		expect((await outlook('0\u0082 other bytes')).sealed).toBe('encrypted');
	});

	it('refuses files that claim more than they hold, and formatting without end', async () => {
		/** Where the file lists a stream, with its first sector 116 bytes further on and its size 120. */
		const at = (bytes: Uint8Array, name: string, from = 0) => Buffer.from(bytes).indexOf(Buffer.from(wide(name)), from);
		const small = msg({ '0037001F': 'Subject', '1000001F': 'Body' });
		const view = new DataView(small.buffer);
		const body = at(small, '__substg1.0_1000001F');
		const first = view.getUint32(body + 116, true);
		view.setUint32(56, 0xffffffff, true);
		view.setUint32(body + 120, 50_000_000, true);
		view.setUint32((view.getUint32(60, true) + 1) * 512 + first * 4, first, true);
		await expect(open(small)).rejects.toThrow(/damaged or cut short/);

		const shared = msg({ '0037001F': 'Subject' }, { attachments: Array.from({ length: 9 }, (_, i) => ({ '3707001F': `${i}.bin`, '37010102': new Uint8Array(i ? 5000 : 90_000) })) });
		const entries = new DataView(shared.buffer);
		const big = at(shared, '__substg1.0_37010102');
		for (let next = big; next >= 0; next = at(shared, '__substg1.0_37010102', next + 128))
			for (const field of [116, 120]) entries.setUint32(next + field, entries.getUint32(big + field, true), true);
		await expect(open(shared)).rejects.toThrow(/damaged or cut short/);

		const rtf = (text: string) => open(msg({ '0037001F': 'r', '10090102': packed(`{\\rtf1\\ansi ${text}}`) }));
		expect((await rtf('one\\bin-6 two')).text).toBe('onetwo');
		await expect(rtf('{'.repeat(5000))).rejects.toThrow(/too complex/);
	});

	it('survives damaged and looping files', async () => {
		const good = msg({ '0037001F': 'Subject', '1000001F': 'Body '.repeat(3000) });
		await expect(open(good.slice(0, 1200))).rejects.toThrow(/damaged or cut short/);
		await expect(open(good.slice(0, 300))).rejects.toThrow(/damaged or cut short/);
		// Every sector chain points back at its own start.
		const loop = good.slice();
		const fat = 512 * (new DataView(loop.buffer).getUint32(76, true) + 1);
		new DataView(loop.buffer).setUint32(fat, 0, true);
		for (let i = 0; i < 128; i++) if (new DataView(loop.buffer).getUint32(fat + i * 4, true) < 0xfffffffa) new DataView(loop.buffer).setUint32(fat + i * 4, i, true);
		await expect(open(loop)).rejects.toThrow(/damaged or cut short/);
		// The same table again and again: each would be loaded, and a small file can list it a million times.
		const again = good.slice();
		const listed = new DataView(again.buffer);
		for (let i = 1; i < 109; i++) listed.setUint32(76 + i * 4, listed.getUint32(76, true), true);
		await expect(open(again)).rejects.toThrow(/damaged or cut short/);
		const other = CFB.utils.cfb_new();
		CFB.utils.cfb_add(other, '/WordDocument', new Uint8Array(5000));
		await expect(open(new Uint8Array(CFB.write(other, { type: 'array' }) as ArrayBuffer))).rejects.toThrow(/isn’t an email/);
	});
});

describe('saving as .eml', () => {
	it('keeps everything, and nothing in a message can add headers of its own', async () => {
		const mail = await eml(FULL);
		const again = await readEmail({ name: 'x.eml', type: '', blob: await toEml(mail) });
		for (const key of ['subject', 'from', 'to', 'cc', 'date'] as const) expect(again[key], key).toEqual(mail[key]);
		expect(again.text.trim()).toBe(mail.text.trim());
		expect(again.unsafeHtml.trim()).toBe(mail.unsafeHtml.trim());
		expect(again.attachments.map((a) => [a.name, a.inline, a.message])).toEqual(mail.attachments.map((a) => [a.name, a.inline, a.message]));
		const hostile: EmailMessage = { ...mail, subject: 'x\r\nBcc: victim@example.com', from: [{ name: 'a"\r\nX-Evil: 1', address: 'a@example.com>\r\nX-Evil: 2' }], attachments: [{ ...mail.attachments[1]!, name: 'a"\r\nX-Evil: 3.txt', type: 'text/plain\r\nX-Evil: 4' }] };
		const text = await (await toEml(hostile)).text();
		expect(text).not.toMatch(/^(?:X-Evil|Bcc):/m);
		expect(encodeHeader('₹'.repeat(40)).split('\r\n ').every((word) => word.length <= 75)).toBe(true);
	});
});

describe('text and PDF copies', () => {
	const html = '<div><h1>Offer</h1><p>Hello <b>Asha</b>,&nbsp;see <a href="https://shop.example/a?b=1&amp;c=2">our shop</a> or <a href="https://x.example">https://x.example/</a>.</p>' +
		'<table><tbody><tr><td><table><tbody><tr><td><p>Laid out</p></td><td><p>in tables</p></td></tr></tbody></table></td></tr></tbody></table>' +
		'<table><tbody><tr><th>Item</th><th>₹</th></tr><tr><td>Thali</td><td>180</td></tr></tbody></table><ul><li>one</li><li>two<br>lines</li></ul><blockquote><p>old</p><p>text</p></blockquote><pre>a  b\n c</pre><hr><p>1 &lt; 2 &amp;&amp; <img alt="logo"></p></div>';

	it('turns cleaned HTML into readable text, whatever tables it was laid out with', () => {
		expect(blocksToText(blocksFromHtml(html))).toBe([
			'Offer', 'Hello Asha, see our shop (https://shop.example/a?b=1&c=2) or https://x.example/.', 'Laid out', 'in tables', 'Item | ₹\nThali | 180',
			'• one\n• two\n  lines', '> old', '> text', 'a  b\n c', '----', '1 < 2 && [logo]'
		].join('\n\n'));
		expect(blocksFromHtml('<p>unclosed <b>bold</p><p>next</p></div></div>').map((b) => b.kind)).toEqual(['paragraph', 'paragraph']);
		expect(blocksFromHtml('   ')).toEqual([]);
		expect(blocksFromText('a\r\nb\r\n\r\n\r\nc').map((b) => 'spans' in b && b.spans[0]!.text)).toEqual(['a\nb', 'c']);
	});

	const copy = (html: string) => blocksToText(blocksFromHtml(html));

	it('keeps everything in lists, whatever is directly in them, and how they count', () => {
		// Gmail puts a list inside a list next to the item it belongs to.
		expect(copy('<ul><li>Documents</li><ul><li>Passport</li><li>PAN card</li></ul><li>Cash</li></ul>')).toBe('• Documents\n  • Passport\n  • PAN card\n• Cash');
		expect(copy('<ul>Bring <b>all</b> of<li>one</li><p>these</p></ul>')).toBe('Bring all of\n\n• one\n  these');
		expect(copy('<ol start="3"><li>three</li><li></li><li>five</li></ol><ol type="a"><li>first</li></ol>')).toBe('3. three\n5. five\n\na. first');
		expect(copy('<ul>'.repeat(40) + '<li>deep</li>')).toBe('deep');
	});

	it('keeps the words of a table apart, with its caption and where its links go', () => {
		const table = '<table><caption>Trains</caption><tbody><tr><td><p>06:30</p><p>09:15</p></td><td><div>12</div><div>50</div></td></tr>' +
			'<tr><td><a href="https://evil.example/x">www.bank.example</a></td><td>10<sup>6</sup></td></tr></tbody></table>';
		expect(copy(table)).toBe('Trains\n\n06:30 09:15 | 12 50\nwww.bank.example (https://evil.example/x) | 10^6');
		// 2 MB of text are read once, not again for each table around it.
		const nested = '<table><tbody><tr><td>'.repeat(120) + 'word '.repeat(400_000) + '</td></tr></tbody></table>'.repeat(120);
		expect(blocksFromHtml(nested)).toHaveLength(1);
	});

	it('writes out where a link goes, unless its text is exactly that', () => {
		expect(copy('<a href="https://x.example/">X.example</a> <a href="https://evil.example">https://bank.example/?to=evil.example</a>')).toBe('X.example https://bank.example/?to=evil.example (https://evil.example)');
		expect(copy('<p>Pay: <a href="https://pay.example/1"><img alt=""></a></p>')).toBe('Pay: https://pay.example/1');
		expect(copy('<a alt=" href=\'https://bank.example\'" href="https://evil.example/">Sign in</a>')).toBe('Sign in (https://evil.example/)');
		expect(copy('<pre>a  b<br>see <a href="https://x.example/1">this</a></pre>')).toBe('a  b\nsee this (https://x.example/1)');
	});

	it('shows what is quoted and what was struck out', () => {
		expect(copy('<p>Yes</p><blockquote><p>Bring</p><ul><li>tea</li></ul><blockquote>When?</blockquote></blockquote>')).toBe('Yes\n\n> Bring\n\n> • tea\n\n> > When?');
		expect(copy('<center>Was <s>₹500</s></center><center>₹300</center>')).toBe('Was ~~₹500~~\n\n₹300');
	});

	it('has the words of HTML that was too much for a page, even around a tag with millions of attributes', () => {
		expect(blocksToText(blocksFromHtml(`<p>Hello</p><b ${'a="1" '.repeat(4_000_000)}>there</b> you`))).toBe('Hello\n\nthere you');
	});

	it('has the plain text when the HTML has no words, and the address for replies', async () => {
		const mail = await eml(['From: a@example.com', 'Reply-To: b@evil.example', 'Subject: s', '', 'All of it']);
		expect(emailText(mail, '<img alt="Banner"><p>\u00a0\u200c</p>')).toBe('From: a@example.com\nReply-To: b@evil.example\nSubject: s\n\n[Banner]\n\nAll of it\n');
		expect(emailText(mail, '<p>Words</p>')).not.toContain('All of it');
		expect(blocksToText(emailBlocks(mail.text, '<img alt="">'))).toBe('All of it');
	});

	it('writes the details, body and file names, and shapes Indian scripts in the PDF', async () => {
		const mail = await eml(FULL);
		const text = emailText(mail, html, 'Asia/Kolkata');
		expect(text).toMatch(/^From: अनीता <anita@example.com>\nTo: Ravi <ravi@example.com>, meera@example.com, Khan, A <khan@example.com>\nCc: Zoë/);
		expect(text).toContain('Date: 15 March 2025 at 14:30 GMT+5:30\nSubject: बिल for March\nAttachments: बिल.pdf, Old ₹ note.eml\nNot included: attachment-1.png\n\nOffer');
		expect(sentText('last Tuesday')).toBe('last Tuesday');
		const pdf = await emailPdf(mail, [...blocksFromHtml(html), ...blocksFromText(`नमस्ते दुनिया\n${'line\n'.repeat(120)}東`)], ctx(), 'Asia/Kolkata');
		expect(pdf).toMatchObject({ missing: ['東'], cut: false });
		expect(pdf.pages).toBeGreaterThan(2);
		const lines = (await pdfLines(pdf.bytes)).flat().join('\n');
		for (const part of ['बिल for March', 'anita@example.com', 'our shop (https://shop.example/a?b=1&c=2)', 'नमस्ते दुनिया', `Page ${pdf.pages} of ${pdf.pages}`]) expect(lines).toContain(part);
	}, 30_000);
});

describe('links that go somewhere else than they say', () => {
	it.each([
		['an invisible character', 'www.my\u200bbank.example'],
		['a filler that counts as a letter', 'www.my\u3164bank.example'],
		['a control character', 'mybank\u0001.example'],
		['a space as thin as a hair', 'mybank\u200a.example'],
		['narrow spaces around its dots', 'www\u2006.\u202fmybank\u205f.example'],
		['other dots', 'www\u2024mybank\uff0eexample'],
		['letters that look like dots', 'mybank\ua4f8com'],
		['the full stop of Chinese and Japanese', 'www。mybank。com'],
		['Chinese around it', '请访问mybank.com。'],
		['Thai around it', 'คลิกที่นี่www.mybank.com'],
		['capitals', 'MYBANK.IN'],
		['one letter', 'X.COM/login'],
		['a capital after its dot', 'Go to MyBank.In now'],
		['a country and what kind of site it is', 'onlinesbi.sbi.co.in'],
		['a new ending', 'mybank.online'],
		['a rare ending after https://', 'https://mybank.zip/login'],
		['an ending in another alphabet', 'мойбанк.рф'],
		['a Cyrillic letter that looks Latin', 'payp\u0430l.com'],
		['one in its ending', 'amazon.\u0441om'],
		['an ending of such letters only', 'PAYPAL.\u0421\u041e\u041c'],
		['words before it', 'Go to www.mybank.example'],
		['words after it', 'www.mybank.example, sign in'],
		['dots before it', 'Visit...mybank.example'],
		['a page of it', 'https://www.mybank.example/login.html'],
		['the end of a file name', 'https://mybank.example.html'],
		['the real place as well', 'mybank.example (evil.example)'],
		['a mail address', 'help@mybank.example'],
		['a mail address with a stray dot', 'help.@mybank.example'],
		['a folder before it', 'login/mybank.example, src/mybank.example'],
		['a name before the real one', 'www.mybank.example@evil.example'],
		['an @ before it', 'Login @www.mybank.com'],
		['nobody before the @', 'https://@mybank.com'],
		['only a colon before the @', 'https://:@mybank.com'],
		['an @ before it and a page after it', 'Pay @mybank.com/login'],
		['a folder for programs before it and a page after it', 'app/mybank.pl/login']
	])('finds an address with %s', (_, text) => {
		expect(elsewhere('https://evil.example/', text)).toBe('evil.example');
	});

	it('knows the sites of banks, services and authorities, whatever they end in', () => {
		const sites =
			'onlinesbi.sbi bank.sbi BANK.SBI mabanque.bnpparibas home.barclays banco.bradesco home.saxo outlook.cloud.microsoft about.google forms.gle/abc repost.aws amazon.jobs connect.sncf global.toyota ' +
			'gov.scot gov.wales gencat.cat be.brussels gov.taipei dnb.no DNB.NO posten.no posten.no/spor nav.no belarusbank.by onliner.by dr.dk rte.ie 20min.ch 10086.cn 1177.se u.ae a.co/d/abc maib.md retail.maib.md 999.md';
		for (const site of sites.split(' ')) {
			expect(elsewhere('https://evil.example/', site), site).toBe('evil.example');
			expect(elsewhere(`https://www.${site}`, site), site).toBeUndefined();
		}
	});

	it('compares phone numbers as they are dialled', () => {
		for (const [link, text] of [
			['tel:+91%2098765%2043210', '+91 98765 43210'], ['tel:%2B91(20)1234-5678', '020 1234 5678'], ['tel:+912012345678;ext=12', '020 1234 5678'], ['tel:+912012345678,,12', '020 1234 5678 ext. 12'], ['tel:+912012345678p12', '020 1234 5678'], ['tel:+912012345678W12', '020 1234 5678']
		] as const) expect(elsewhere(link, text), link).toBeUndefined();
		for (const link of ['tel:+19005550123', 'tel:+1%20900%20555%200123', 'tel:+19005550123;ext=18001234567', 'tel:,+19005550123']) expect(elsewhere(link, '1800 123 4567'), link).toBe('+19005550123');
	});

	it('looks inside the links of company mail filters', () => {
		const microsoft = (to: string) => `https://nam02.safelinks.protection.outlook.com/?url=${encodeURIComponent(to)}&data=05%7C01%7C&sdata=a%3D&reserved=0`;
		const proofpoint = (to: string) => `https://urldefense.com/v3/__${to}__;Iw!!abc!def$`;
		const older = (to: string) => `https://urldefense.proofpoint.com/v2/url?u=${encodeURIComponent(to).replaceAll('-', '%2D').replaceAll('_', '%5F').replaceAll('%2F', '_').replaceAll('%', '-')}&d=Dw&e=`;
		const barracuda = (to: string) => `https://linkprotect.cudasvc.com/url?a=${encodeURIComponent(to)}&c=E,1,5bEVim247z1fGh&typo=1`;
		for (const filter of [microsoft, proofpoint, older, barracuda, (to: string) => microsoft(proofpoint(to))]) {
			const link = filter('https://www.my-bank.example/a_b?c=1');
			for (const text of ['www.my-bank.example', 'https://my-bank.example/a_b', link]) expect(elsewhere(link, text), link).toBeUndefined();
			expect(elsewhere(filter('https://evil.example/www.my-bank.example'), 'www.my-bank.example'), link).toBe('evil.example');
			expect(elsewhere(filter('https://www.my-bank.example@evil.example/'), 'www.my-bank.example'), link).toBe('evil.example');
		}
		expect(elsewhere(microsoft('https://evil.example/'), 'outlook.com')).toBe('evil.example');
		// Only theirs, and only when it's certain what is inside.
		for (const [link, host] of [
			[microsoft('https://www.mybank.example/').replace('.com/', '.com.evil.example/'), 'nam02.safelinks.protection.outlook.com.evil.example'], ['https://evil.example/?url=https://www.mybank.example/', 'evil.example'],
			[microsoft('javascript:run()'), 'nam02.safelinks.protection.outlook.com'], [`${microsoft('https://www.mybank.example/')}&URL=https://evil.example/`, 'nam02.safelinks.protection.outlook.com'],
			[proofpoint('https://www.my*bank.example/'), 'urldefense.com'], ['https://urldefense.com/v3/?__https://www.mybank.example/__;', 'urldefense.com'],
			// Mimecast's and Cisco's have an address in them that anyone can change.
			['https://protect-eu.mimecast.com/s/AbC?domain=mybank.example', 'protect-eu.mimecast.com'], ['https://secure-web.cisco.com/1aB/https%3A%2F%2Fwww.mybank.example', 'secure-web.cisco.com']
		] as const) expect(elsewhere(link, 'www.mybank.example'), link).toBe(host);
	});

	it('compares mail addresses and phone numbers, and what a link is part of', () => {
		expect(elsewhere('mailto:x@evil.example', 'help@mybank.example')).toBe('evil.example');
		expect(elsewhere('mailto:mybank.help@mail.example', 'help@mail.example')).toBe('mybank.help@mail.example');
		expect(elsewhere('mailto:help@mybank.example?bcc=x@evil.example', 'help@mybank.example')).toBe('evil.example');
		expect(elsewhere('mailto:"www.mybank.example, your bank"@evil.example', 'help@mybank.example')).toBe('evil.example');
		expect(elsewhere('mailto:help@mybank.example%3Cx@evil.example%3E', 'help@mybank.example')).toBe('evil.example');
		expect(elsewhere('tel:+19005550123', '1800 123 4567')).toBe('+19005550123');
		for (const [before, text, after] of [['https://www.mybank.example/', 'login', ''], ['', 'mybank', '.example'], ['mybank\u2006', '.example', ''], ['M', 'ybank.Com', '']] as const)
			expect(elsewhere('https://evil.example/', text, before, after), text).toBe('evil.example');
		expect(elsewhere('https://mybank.co/', 'mybank.co', '', 'm')).toBe('mybank.co');
		// www.com is a site of its own, not the start of every address in .com.
		expect(elsewhere('https://www.com/', 'www.mybank.com')).toBe('www.com');
		expect(elsewhere('https://evilbank.example/', 'bank.example')).toBe('evilbank.example');
	});

	it('lets ordinary links be, in any language', () => {
		const ordinary = [
			'Read more', 'S.Kumar at 9.30am', 'Save ₹1,200.50 (e.g. today)', 'Sale@50% off', 'Read our terms.Learn more', 'terms.In case of doubt', 'OFFER.CLICK HERE', 'today.AI can help',
			'Invoice.pdf', 'Meeting recording.mp4', 'contacts.vcf', 'IMG_2031.heic', 'photos.zip', 'holiday.mov', 'notes.md', 'setup.sh', 'main.py', 'app.apk', 'Learn ASP.NET', 'Node.js 26', 'com.example.app',
			'@mamaearth.in', 'Follow us (@mamaearth.in)', 'Do you know @mamaearth.in? It’s new', 'Instagram/@mamaearth.in: new', 'src/main.rs', 'crates/core/src/lib.rs:42', 'Changed lib/Parser.pm', 'docs/orange.md',
			'Book with Dr.Rao', 'Call Dr.De Souza', 'ABC Technologies Pvt.Ltd', 'Govt.of India', 'M.G.Road', 'Sr.No 12', 'Rs.in lakhs', '1200 sq.ft.in Baner', 'Mon.to Fri', '10.am to 5.pm', '9.30 a.m.to 5 p.m.', 'B.Tech, B.COM and Ph.D.', 'B.Sc.IT admissions', 'B.Tech.in CSE', 'Class.VI', 'Booking.ID',
			'डॉ.राव से मिलें', 'और जानें।यहाँ', 'திரு.குமார்', 'আরও জানুন।এখানে', 'مزید پڑھیں۔یہاں', 'اقرأ المزيد.هنا', '詳しくは。こちら', '了解更多。点击这里', 'https://で始まる', '자세히 보기.여기', 'อ่านเพิ่มเติม.ที่นี่',
			'Sr.no', 'Sr.No/Date', 'REF.NO.', 'order.no', 'MOBILE.NO', 'Prod.by Dr.Dre', 'mfd.by', '100 sq.km', 'bal.cr', 'terms.Google may', 'parcel.DHL will', 'IT-отдел', 'PDF.Со скидкой',
			'z.B. hier', 'Art.Nr. 12345', 'Hier klicken.Es lohnt sich', 'geb.am 12.03.1985', 'Dhr.de Vries', 'Klaar.Er is meer', 'ici.En savoir plus', 'Mme.de Staël', 'aquí.No', 'Avda.de América 5', 'por semana.Com 6 pessoas', 'qui.La guida', 'Gent.mo Sig. Rossi', 'tutaj.Na', 'buraya.Ve', 'т.е. здесь', 'ул.Ленина', 'Jl.MH Thamrin', 'TP.HCM'
		];
		for (const text of ordinary) for (const link of ['https://click.mailer.example/x', 'mailto:hi@shop.example']) expect(elsewhere(link, text), text).toBeUndefined();
		// The same with a space missing where the link starts or ends.
		for (const [before, text, after] of [
			['terms.', 'Learn more', ''], ['Flipkart.', 'To unsubscribe', ''], ['conditions.', 'In detail', ''], ['です。', 'こちら', ''], ['', 'here', '.To'], ['', 'Flipkart', '.In'], ['www.shop.example|', 'Unsubscribe', ''], ['(shop.com)', 'More', ',shop.in']
		] as const) expect(elsewhere('https://click.mailer.example/x', text, before, after), before + text + after).toBeUndefined();
		expect(elsewhere('https://shop.example/', 'shop.example', 'Visit', 'today')).toBeUndefined();
		for (const [link, text] of [
			['https://www.bank.example/help', 'bank.example'], ['https://login.bank.example/', 'Visit www.bank.example.'], ['mailto:Help@Bank.example?subject=Hi', 'help@bank.example'],
			['https://bank.example/a.pdf', 'https://bank.example/a.pdf'], ['http://10.0.0.1/', 'http://10.0.0.1/'], ['mailto:help@bank.example', 'bank.example'], ['tel:+912012345678', '020 1234 5678 (9.30am to 5pm)'], ['http://उदाहरण.भारत/', 'उदाहरण.भारत']
		] as const) expect(elsewhere(link, text), text).toBeUndefined();
	});
});

describe('who gets a reply', () => {
	it('names everyone the message isn’t from, reading each address only a few times', () => {
		let read = 0;
		const people = (name: string, count: number) =>
			Array.from({ length: count }, (_, i) => ({
				name: '',
				get address() {
					read++;
					return `${name}${i}@Example.com`;
				}
			}));
		expect(otherReplies({ from: people('asha', 5000), replyTo: [...people('ASHA', 5000), ...people('ravi', 5000)] })).toHaveLength(5000);
		expect(read).toBeLessThan(60_000);
	});
});
