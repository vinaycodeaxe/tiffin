import { describe, expect, it } from 'vitest';
import { CFB } from 'xlsx';
import { attachmentName, encodeHeader, readEmail, toEml, type EmailMessage } from '../src/lib/email';
import { emailPdf } from '../src/lib/email-pdf';
import { blocksFromHtml, blocksFromText, blocksToText, emailText, sentText } from '../src/lib/email-text';
import { readRtf, unpackRtf } from '../src/lib/rtf-body';
import { ctx, file, pdfLines } from './helpers';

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
	});
});

type Props = Record<string, string | Uint8Array | number | bigint>;
const wide = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));

/** The parts of an Outlook message, written by SheetJS's compound file code rather than ours. */
function addProps(cfb: ReturnType<typeof CFB.utils.cfb_new>, folder: string, props: Props, header: number) {
	const table: number[] = Array<number>(header).fill(0);
	for (const [tag, value] of Object.entries(props)) {
		const entry = new DataView(new ArrayBuffer(16));
		entry.setUint32(0, parseInt(tag, 16), true);
		if (typeof value === 'number') entry.setInt32(8, value, true);
		else if (typeof value === 'bigint') entry.setBigUint64(8, value, true);
		else {
			const data = typeof value === 'string' ? (tag.endsWith('001F') ? wide(value) : new Uint8Array(Buffer.from(value, 'latin1'))) : value;
			CFB.utils.cfb_add(cfb, `${folder}/__substg1.0_${tag}`, data);
			entry.setUint32(8, data.length, true);
		}
		table.push(...new Uint8Array(entry.buffer));
	}
	CFB.utils.cfb_add(cfb, `${folder}/__properties_version1.0`, new Uint8Array(table));
}

function msg(props: Props, { recipients = [], attachments = [], nested }: { recipients?: Props[]; attachments?: Props[]; nested?: Props } = {}) {
	const cfb = CFB.utils.cfb_new();
	addProps(cfb, '', props, 32);
	recipients.forEach((r, i) => addProps(cfb, `/__recip_version1.0_#0000000${i}`, r, 8));
	attachments.forEach((a, i) => addProps(cfb, `/__attach_version1.0_#0000000${i}`, a, 8));
	if (nested) {
		const folder = `/__attach_version1.0_#0000000${attachments.length}`;
		addProps(cfb, folder, { '37050003': 5, '3001001F': 'ignored' }, 8);
		addProps(cfb, `${folder}/__substg1.0_3701000D`, nested, 24);
	}
	return new Uint8Array(CFB.write(cfb, { type: 'array' }) as ArrayBuffer);
}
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

	it('writes the details, body and file names, and shapes Indian scripts in the PDF', async () => {
		const mail = await eml(FULL);
		const text = emailText(mail, blocksFromHtml(html), 'Asia/Kolkata');
		expect(text).toMatch(/^From: अनीता <anita@example.com>\nTo: Ravi <ravi@example.com>, meera@example.com, Khan, A <khan@example.com>\nCc: Zoë/);
		expect(text).toContain('Date: 15 March 2025 at 14:30 GMT+5:30\nSubject: बिल for March\nAttachments: बिल.pdf, Old ₹ note.eml\n\nOffer');
		expect(sentText('last Tuesday')).toBe('last Tuesday');
		const pdf = await emailPdf(mail, [...blocksFromHtml(html), ...blocksFromText(`नमस्ते दुनिया\n${'line\n'.repeat(120)}東`)], ctx(), 'Asia/Kolkata');
		expect(pdf).toMatchObject({ missing: ['東'], cut: false });
		expect(pdf.pages).toBeGreaterThan(2);
		const lines = (await pdfLines(pdf.bytes)).flat().join('\n');
		for (const part of ['बिल for March', 'anita@example.com', 'our shop (https://shop.example/a?b=1&c=2)', 'नमस्ते दुनिया', `Page ${pdf.pages} of ${pdf.pages}`]) expect(lines).toContain(part);
	});
});
