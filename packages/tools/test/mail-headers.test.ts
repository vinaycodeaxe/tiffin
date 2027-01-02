import { renderMessage } from '@tiffin/core';
import { describe, expect, it, vi } from 'vitest';
import { msgHeaders } from '../src/lib/email';
import { analyse, type Analysis } from '../src/security/mail/analyse';
import { bodyFor, isSameText, isSigned, recordIn, signaturesIn } from '../src/security/mail/dkim';
import { organisation, splitMail, timeIn, type Mail } from '../src/security/mail/headers';
import { SAMPLE_MAIL, SAMPLE_RECORD } from '../src/security/mail/sample';
import { handover, resultsOf, routeOf } from '../src/security/mail/servers';
import { scoresIn } from '../src/security/mail/spam';
import { msg } from './make-files';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (own: Uint8Array | null) => (own ? new TextDecoder().decode(own) : null);
const mailOf = (...lines: string[]) => splitMail(bytes(lines.join('\n')));
const names = ({ headers }: Mail) => headers.map(({ name }) => name).join();
const about = (...lines: string[]) => analyse(mailOf(...lines));
const signs = ({ signs: list }: Analysis) => list.map(({ id }) => id);

describe('splits a mail', () => {
	it('into its headers and its text, as they are', () => {
		const mail = splitMail(bytes('Received: by a;\r\n\tnow\r\nFrom : B <b@x.example>\r\nSubject: caf\u00e9\r\n\r\n\r\nText\r\nFrom: nobody\r\n'));
		expect(mail.headers.map(({ name, value }) => [name, value])).toEqual([['Received', 'by a; now'], ['From', 'B <b@x.example>'], ['Subject', 'caf\u00e9']]);
		expect(mail.headers[0]!.raw).toBe('Received: by a;\r\n\tnow');
		expect(text(mail.body)).toBe('\r\nText\r\nFrom: nobody\r\n');
	});

	it('after a mailbox’s first line, empty lines, and a length as in Apple’s files', () => {
		expect(names(mailOf('From a@x.example Sat Jan  2 10:00:00 2027', 'Received: by a', 'To: b'))).toBe('Received,To');
		expect(names(mailOf('', '  ', 'Received: by a', 'To: b'))).toBe('Received,To');
		const own = 'Received: by a\nTo: b\n\nText\n';
		const apple = splitMail(bytes(`${own.length}       \n${own}<?xml version="1.0"?><plist/>`));
		expect([names(apple), text(apple.body)]).toEqual(['Received,To', 'Text\n']);
	});

	it('from Gmail’s page, and when lines lost their spaces', () => {
		const page = ['Message ID\t<a@x>', 'Created at:\tSat, Jan 2, 2027 (Delivered after 1 second)', 'From:\tShop', 'Subject:\tNews', "SPF:\tPASS with IP 198.51.100.4", "DKIM:\t'PASS' with domain x.example", 'Download Original', 'Copy to clipboard', '', 'Delivered-To: b@x.example', 'Received: from a', 'by b.example with SMTP', 'From: Shop <a@x.example>', '', 'Text'];
		const mail = mailOf(...page);
		expect(mail.headers.map(({ name, value }) => `${name}: ${value}`)).toEqual(['Delivered-To: b@x.example', 'Received: from a by b.example with SMTP', 'From: Shop <a@x.example>']);
		expect(names(mailOf('Just some text', 'and more'))).toBe('');
	});

	it('whatever a line looks like', () => {
		// Signatures have such lists, and a line without a word goes on with the one before.
		expect(names(mailOf('Received: by a', 'DKIM-Signature: v=1;', 'h=from:to:subject;', 'From: b'))).toBe('Received,DKIM-Signature,From');
		expect(names(mailOf('Received: by a', ' \t', 'From: b', '', 'Text: c'))).toBe('Received,From');
		const many = mailOf('Received: by a', ...Array.from({ length: 2100 }, (_, i) => `X-${i}: a`), 'From: b');
		expect([many.cut, many.headers.length]).toEqual([true, 2000]);
	});

	it('of Outlook, which keeps the headers on their own', () => {
		expect(msgHeaders(msg({ '007D001F': 'Microsoft Mail Internet Headers Version 2.0\r\nReceived: by a\r\nFrom: b' }))).toBe('Received: by a\r\nFrom: b');
		expect(msgHeaders(msg({ '0037001F': 'Hello' }))).toBe('');
	});
});

it('reads times as servers write them', () => {
	const time = Date.UTC(2027, 0, 2, 4, 10, 8);
	for (const own of ['Sat, 2 Jan 2027 04:10:08 +0000', 'Sat,  2 Jan 2027 09:40:08 +0530 (IST)', '2 Jan 2027 04:10:08 -0000', 'Fri, 01 Jan 2027 20:10:08 -0800 (PST)', 'Fri, 1 Jan 27 20:10:08 PST', '2027-01-02 04:10:08.123 +0000 UTC']) expect(timeIn(own), own).toBe(time);
	expect(timeIn('yesterday')).toBeNull();
});

it('knows what belongs to one owner', () => {
	for (const [domain, own] of [['mail.a.example', 'a.example'], ['a.example', 'a.example'], ['www.bank.co.in', 'bank.co.in'], ['mail.gov.in', 'mail.gov.in'], ['x.y.de', 'y.de'], ['192.0.2.1', '192.0.2.1'], ['a.lloyds.uk.com', 'lloyds.uk.com'], ['a.b.github.io', 'b.github.io']]) expect(organisation(domain!), domain).toBe(own);
});

describe('follows the way', () => {
	const hop = (line: string) => routeOf(mailOf(`Received: ${line}`).headers)[0];
	it.each([
		['Postfix', 'from mx.a.example (mail.a.example [203.0.113.5]) (using TLSv1.3 with cipher X (256/256 bits)) by mx.b.example (Postfix) with ESMTPS id 1 for <x@b.example>; Sat, 2 Jan 2027 04:10:08 +0000 (UTC)', { said: 'mx.a.example', name: 'mail.a.example', ip: '203.0.113.5', by: 'mx.b.example', protocol: 'ESMTPS', encrypted: true, tls: 'TLS 1.3' }],
		['Gmail', 'by 2002:a05:6a10:ad95:b0:517:4b8f:1c6f with SMTP id x; Fri, 1 Jan 2027 20:10:12 -0800 (PST)', { said: '', name: '', ip: '', by: '2002:a05:6a10:ad95:b0:517:4b8f:1c6f', encrypted: false }],
		['Microsoft', 'from A.prod.outlook.com (2603:10b6:8:98::17) by B.prod.outlook.com (2603:10b6:8:4c4::11) with Microsoft SMTP Server (version=TLS1_2, cipher=X) id 15.21; Fri, 9 Oct 2026 13:39:55 +0000', { said: 'A.prod.outlook.com', ip: '2603:10b6:8:98::17', by: 'B.prod.outlook.com', protocol: '', encrypted: true, tls: 'TLS 1.2' }],
		['Exim', 'from [2001:db8::2808] (helo=laptop.a.example) by mx with esmtpsa  (TLS1.3) tls X (Exim 4.96) (envelope-from <j@a.example>) id 1x; Thu, 08 Oct 2026 16:33:08 +0200', { said: 'laptop.a.example', ip: '2001:db8::2808', by: 'mx', encrypted: true }],
		['qmail', 'from unknown (HELO pc.a.example) (203.0.113.33) by mx.b.example with SMTP; 8 Mar 2017 05:57:05 -0000', { said: 'pc.a.example', ip: '203.0.113.33', by: 'mx.b.example', encrypted: false }]
	])('of %s', (_, line, expected) => expect(hop(line)).toMatchObject(expected));

	it('and knows which lines the sender could have made up', () => {
		const { headers } = mailOf(
			'Received: from in.mail.b.example (10.0.0.3) by box.mail.b.example with LMTP; Sat, 2 Jan 2027 04:10:11 +0000', 'Authentication-Results: mx.b.example; dkim=fail header.d=a.example',
			'Received: from real.c.example (real.c.example [203.0.113.5]) by mx.b.example with ESMTP; Sat, 2 Jan 2027 04:10:10 +0000', 'Received-SPF: pass (mx.b.example: domain of x@c.example designates it) client-ip=203.0.113.5',
			'Received: from mail.a.example (mail.a.example [192.0.2.1]) by mx.b.example with ESMTPS; Sat, 2 Jan 2027 05:00:00 +0000', 'Authentication-Results: mx.b.example; dkim=pass header.d=a.example'
		);
		const hops = routeOf(headers);
		expect(hops.map(({ said, trusted, took }) => [said, trusted, took])).toEqual([['mail.a.example', false, null], ['real.c.example', true, -2_990_000], ['in.mail.b.example', true, 1000]]);
		expect(handover(hops)).toMatchObject({ ip: '203.0.113.5', encrypted: false });
		expect(resultsOf(headers, hops).map(({ method, result, trusted, doubtful, facts }) => [method, result, trusted, doubtful, facts['smtp.mailfrom']])).toEqual([['dkim', 'fail', true, undefined, undefined], ['spf', 'pass', false, true, 'x@c.example'], ['dkim', 'pass', false, undefined, undefined]]);
	});
});

describe('checks signatures', () => {
	/** The example of RFC 8463, with its two signatures and the DNS answers as they're printed there. */
	const official = [
		'DKIM-Signature: v=1; a=ed25519-sha256; c=relaxed/relaxed;', ' d=football.example.com; i=@football.example.com;', ' q=dns/txt; s=brisbane; t=1528637909; h=from : to :', ' subject : date : message-id : from : subject : date;', ' bh=2jUSOH9NhtVGCQWNr9BrIAPreKQjO6Sn7XIkfJVOzv8=;',
		' b=/gCrinpcQOoIfuHNQIbq4pgh9kyIK3AQUdt9OdqQehSwhEIug4D11Bus', ' Fa3bT3FY5OsU7ZbnKELq+eXdp1Q1Dw==', 'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;', ' d=football.example.com; i=@football.example.com;', ' q=dns/txt; s=test; t=1528637909; h=from : to : subject :', ' date : message-id : from : subject : date;',
		' bh=2jUSOH9NhtVGCQWNr9BrIAPreKQjO6Sn7XIkfJVOzv8=;', ' b=F45dVWDfMbQDGHJFlXUNB2HKfbCeLRyhDXgFpEL8GwpsRe0IeIixNTe3', ' DhCVlUrSjV4BwcVcOF6+FF3Zo9Rpo1tFOeS9mPYQTnGdaSGsgeefOsk2Jz', ' dA+L10TeYt9BgDfQNZtKdN1WO//KgIqXP7OdEFE4LjFYNcUxZQ4FADY+8=',
		'From: Joe SixPack <joe@football.example.com>', 'To: Suzie Q <suzie@shopping.example.net>', 'Subject: Is dinner ready?', 'Date: Fri, 11 Jul 2003 21:00:37 -0700 (PDT)', 'Message-ID: <20030712040037.46341.5F8J@football.example.com>', '', 'Hi.', '', 'We lost the game.  Are you hungry yet?', '', 'Joe.', ''
	];
	const ed = 'brisbane._domainkey.football.example.com. IN TXT (\n "v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=")';
	const rsa = 'test._domainkey.football.example.com. IN TXT (\n "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDkHlOQoBTzWR"\n "iGs5V6NpP3idY6Wk08a5qhdR6wy5bdOKb2jLQiY/J16JYi0Qvx/byYzCNb3W91y3FutAC"\n "DfzwQ/BC/e/8uBsCR+yz1Lxj+PL6lHvqMKrM3rG4hstT5QjvHO9PzoxZyVYLzBfO2EeC3"\n "Ip3G+2kryOTIKT+l/K4w3QIDAQAB")';

	it('of the standard’s own example', async () => {
		const mail = mailOf(...official);
		const [first, second] = signaturesIn(mail.headers) as [ReturnType<typeof signaturesIn>[number], ReturnType<typeof signaturesIn>[number]];
		expect(first).toMatchObject({ domain: 'football.example.com', record: 'brisbane._domainkey.football.example.com', algorithm: 'ed25519-sha256', signed: 1528637909000, length: null });
		expect([await isSameText(mail, first), await isSameText(mail, second)]).toEqual([true, true]);
		expect([await isSigned(mail, first, ed), await isSigned(mail, second, rsa)]).toEqual(['yes', 'yes']);
		expect([await isSigned(mail, first, rsa), await isSigned(mail, second, SAMPLE_RECORD)]).toEqual(['no', 'no']);
		// Somebody else in From, or another word in the text.
		const other = mailOf(...official.map((line) => line.replace('joe@', 'jim@')));
		expect([await isSameText(other, second), await isSigned(other, second, rsa)]).toEqual([true, 'no']);
		const changed = mailOf(...official.map((line) => line.replace('lost', 'won')));
		expect([await isSameText(changed, second), await isSigned(changed, second, rsa)]).toEqual([false, 'yes']);
		expect(await isSameText({ ...mail, body: null }, first)).toBeNull();
	});

	it('of the sample, which dkimpy signed', async () => {
		const mail = splitMail(bytes(SAMPLE_MAIL));
		const [own] = signaturesIn(mail.headers);
		expect([await isSameText(mail, own!), await isSigned(mail, own!, SAMPLE_RECORD)]).toEqual([true, 'yes']);
	});

	it('made with a key or a way that others can work out', async () => {
		const pem = { name: 'RSASSA-PKCS1-v1_5', publicExponent: new Uint8Array([1, 0, 1]) };
		const verdict = async (modulusLength: number, hash: string, subject = 'Voil\u00e0') => {
			const { publicKey, privateKey } = await crypto.subtle.generateKey({ ...pem, modulusLength, hash }, true, ['sign', 'verify']);
			const head = [`DKIM-Signature: v=1; a=rsa-${hash.toLowerCase().replace('-', '')}; c=relaxed/relaxed; d=x.example; s=a; h=from:subject; bh=; b=`, 'From: a@x.example', `Subject: ${subject}`, 'To: b'];
			const text = `from:a@x.example\r\nsubject:${subject}\r\n${head[0]!.replace('DKIM-Signature: ', 'dkim-signature:')}`;
			const signature = Buffer.from(await crypto.subtle.sign(pem.name, privateKey, bytes(text))).toString('base64');
			const mail = mailOf(head[0] + signature, ...head.slice(1));
			return isSigned(mail, signaturesIn(mail.headers)[0]!, `v=DKIM1; p=${Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')}`);
		};
		expect([await verdict(1024, 'SHA-256'), await verdict(1024, 'SHA-1'), await verdict(512, 'SHA-256')]).toEqual(['yes', 'weak', 'weak']);
	});

	it('with spaces and empty lines counted as the standard says', () => {
		const body = (own: string, relaxed: boolean) => text(bodyFor(bytes(own), relaxed));
		expect(body(' C \r\nD \t E\r\n\r\n\r\n', true)).toBe(' C\r\nD E\r\n');
		expect(body(' C \r\nD \t E\r\n\r\n\r\n', false)).toBe(' C \r\nD \t E\r\n');
		expect([body('', true), body('', false), body('\r\n\r\n', true), body('\r\n\r\n', false), body('a\nb', true)]).toEqual(['', '\r\n', '', '\r\n', 'a\r\nb\r\n']);
	});

	it('and says what’s wrong with a key', async () => {
		const mail = mailOf(...official);
		const [own] = signaturesIn(mail.headers);
		for (const [record, verdict] of [['hello', 'record'], ['v=spf1 -all', 'record'], ['v=DKIM1; p=', 'revoked'], ['v=DKIM1; k=ed25519; p=%%', 'damaged'], ['v=DKIM1; k=ed25519; p=11qYAYKx', 'damaged'], ['p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=; k=ed25519', 'yes']]) expect(await isSigned(mail, own!, record!), record).toBe(verdict);
		expect(recordIn('s1._domainkey.x.example.\t300\tIN\tTXT\t"v=DKIM1\\; k=rsa\\; " "p=AB" "CD"')).toMatchObject({ v: 'DKIM1', k: 'rsa', p: 'ABCD' });
		// A key that came over with a wrong letter, or without its end. In the number itself, a letter makes another key.
		const second = signaturesIn(mail.headers)[1]!;
		const copied = (from: string, to: string) => isSigned(mail, second, rsa.replace(from, to));
		expect([await copied('MIGfMA0', 'MIGeMA0'), await copied('Ip3G+2kryOTIKT+l/K4w3QIDAQAB', ''), await copied('NpP3idY', 'NpP3adY')]).toEqual(['damaged', 'damaged', 'no']);
		expect(await isSigned({ ...mail, headers: mail.headers.map((line) => ({ ...line, value: line.value.replace('b=F45dVWDf', 'b=F45%') })) }, second, rsa)).toBe('no');
		expect(await isSigned(mail, { ...second, algorithm: 'rsa-sha512' }, rsa)).toBe('unknown');
		const older = vi.spyOn(crypto.subtle, 'importKey').mockRejectedValue(new DOMException('', 'NotSupportedError'));
		expect(await isSigned(mail, own!, ed)).toBe('unknown');
		older.mockRestore();
	});
});

describe('says who sent it', () => {
	const from = 'From: Bank <service@bank.example>';
	const taken = 'Received: from out.mailer.example (out.mailer.example [203.0.113.24]) by mx.b.example with ESMTPS; Sat, 2 Jan 2027 04:10:10 +0000';
	const checked = (results: string) => about(`Authentication-Results: mx.b.example; ${results}`, taken, from);

	it.each([
		['confirmed', 'spf=pass smtp.mailfrom=x@mailer.example; dkim=pass header.i=@mail.bank.example; dmarc=pass header.from=bank.example'],
		['confirmed', 'dkim=pass header.d=bank.example'],
		['confirmed', 'dmarc=success(p=REJECT,sp=REJECT) header.from=bank.example'],
		['other', 'spf=pass smtp.mailfrom=mailer.example; dkim=pass header.d=mail.mailer.example; dmarc=fail header.from=bank.example'],
		['failed', 'spf=softfail smtp.mailfrom=bank.example; dkim=none header.d=none; dmarc=fail action=quarantine header.from=bank.example'],
		['unknown', 'x=y; iprev=pass']
	])('%s: %s', async (state, results) => expect(await checked(results)).toMatchObject({ state, domain: 'bank.example', other: state === 'other' ? 'mailer.example' : '', provider: 'b.example', handed: { ip: '203.0.113.24' } }));

	describe('at Gmail, whose own lines are right above those of the sender', () => {
		const gmail = (own: string[], ...sent: string[]) => about(
			'Received: by 2002:a05:6a10:ad95:b0:517:4b8f:1c6f with SMTP id x; Fri, 1 Jan 2027 20:10:12 -0800 (PST)', 'Received: from evil.example (evil.example. [203.0.113.5]) by mx.google.com with ESMTPS id y for <me@gmail.com>; Fri, 1 Jan 2027 20:10:11 -0800 (PST)', ...own, ...sent, from
		);
		const spf = 'Received-SPF: softfail (google.com: domain of transitioning service@bank.example does not designate 203.0.113.5 as permitted sender) client-ip=203.0.113.5;';
		const results = 'Authentication-Results: mx.google.com; spf=softfail (google.com: domain of transitioning service@bank.example does not designate 203.0.113.5 as permitted sender) smtp.mailfrom=service@bank.example; dmarc=fail (p=NONE) header.from=bank.example';
		it('takes only those', async () => {
			expect(await gmail([spf, results])).toMatchObject({ state: 'failed', provider: 'google.com', claims: [], signs: [] });
			const good = await gmail(['Received-SPF: pass (google.com: domain of a@bank.example designates 203.0.113.5 as permitted sender) client-ip=203.0.113.5;', 'Authentication-Results: mx.google.com; dkim=pass header.i=@bank.example header.s=a; spf=pass smtp.mailfrom=a@bank.example; dmarc=pass header.from=bank.example']);
			expect([good.state, good.rows.length, signs(good)]).toEqual(['confirmed', 3, []]);
		});
		it.each([
			['another server’s name', 'Authentication-Results: x; dkim=pass header.d=bank.example'], ['Gmail’s name', 'Authentication-Results: mx.google.com; dkim=pass header.d=bank.example; dmarc=pass header.from=bank.example'],
			['the older form', 'Received-SPF: pass (google.com: domain of service@bank.example designates 203.0.113.5 as permitted sender) envelope-from=service@bank.example'], ['a later place', 'X-Mailer: a\nAuthentication-Results: mx.google.com; dkim=pass header.d=bank.example']
		])('and nothing that the sender wrote with %s', async (_, line) => {
			for (const own of [[spf, results], [spf, results.replace(/; dmarc.*/, '')]]) {
				const mail = await gmail(own, ...line.split('\n'));
				expect([mail.state, signs(mail)], line).toEqual(['failed', ['claims']]);
			}
		});
	});

	it('only as far as its own results can be told from others', async () => {
		// This server writes below its line, where the sender could as well.
		const own = await about(taken, 'Authentication-Results: mx.b.example; dkim=pass header.d=bank.example', from);
		expect([own.state, own.unsure, own.rows, own.claims.length, signs(own)]).toEqual(['unknown', true, [], 1, []]);
		// Without any server's line, nobody knows who wrote it.
		expect(await about('Authentication-Results: mx.b.example; dkim=pass header.d=bank.example', from)).toMatchObject({ state: 'unknown', unsure: false, signs: [] });
		// From one customer of a large provider to another: the older results came with the mail.
		const inside = await about(
			'Authentication-Results: spf=pass smtp.mailfrom=evil.example; dkim=none header.d=none; dmarc=none header.from=bank.example', 'Received: from A.prod.outlook.com (2603:10a6:208::1) by B.prod.outlook.com (2603:10a6:208::2) with Microsoft SMTP Server; Sat, 2 Jan 2027 04:10:12 +0000',
			'Authentication-Results: dkim=pass header.d=bank.example; dmarc=pass header.from=bank.example', 'Received: from evil.example (203.0.113.5) by A.mail.protection.outlook.com (10.0.0.1) with Microsoft SMTP Server; Sat, 2 Jan 2027 04:10:10 +0000', from
		);
		expect([inside.state, inside.other]).toEqual(['other', 'evil.example']);
	});

	it.each([
		['its own name at the provider', 'from out.b.example (evil.example [203.0.113.5]) by mx.b.example with ESMTPS'], ['its own name after EHLO', 'from 203.0.113.5 (EHLO out.b.example) by mx.b.example with SMTPs'],
		['a name that may be forged', 'from out.b.example (out.b.example [203.0.113.5] (may be forged)) by mx.b.example with ESMTPS'], ['no address', 'from evil.example by mx.b.example with ESMTP']
	])('whatever it calls itself: %s', async (_, line) => {
		const time = '; Sat, 2 Jan 2027 04:10:10 +0000';
		const own = await about('Authentication-Results: mx.b.example; spf=fail smtp.mailfrom=bank.example', `Received: ${line}${time}`, `Received: from mail.bank.example (mail.bank.example [192.0.2.1]) by mx.b.example with ESMTPS${time}`, 'Authentication-Results: mx.b.example; dkim=pass header.d=bank.example; dmarc=pass header.from=bank.example', from);
		expect([own.state, signs(own)]).toEqual(['failed', ['claims']]);
	});

	it('by the whole address that was checked', async () => {
		for (const address of ['"x@bank.example"@evil.example', 'any@bank.example(.evil.example', '"a;b"@evil.example', '"x smtp.mailfrom=y@bank.example"@evil.example']) {
			const own = await checked(`spf=pass (b: domain of ${address} designates it) smtp.mailfrom=${address}; dkim=none header.d=none`);
			expect([own.state, own.other], address).toEqual(['other', 'evil.example']);
			expect((await checked(`spf=pass smtp.mailfrom=${address}; dmarc=fail header.from=bank.example`)).rows.map(({ method }) => method), address).toEqual(['spf', 'dmarc']);
		}
	});

	it('and never better than the provider', async () => {
		const own = await about('Authentication-Results: mx.b.example; dkim=pass header.d=evil.uk.com; dmarc=fail header.from=lloyds.uk.com', taken, 'From: x@lloyds.uk.com');
		expect([own.state, own.other]).toEqual(['other', 'evil.uk.com']);
		expect((await checked('dkim=pass header.d=bank.example; dmarc=fail header.from=bank.example')).state).toBe('other');
		expect((await checked('dkim=pass header.d=bank.example; dmarc=none header.from=bank.example')).state).toBe('confirmed');
		// Nobody checked anything.
		expect(renderMessage((await checked('spf=pass smtp.mailfrom=bank.example; compauth=none reason=000')).rows.at(-1)!.text)).toBe('This couldn’t be checked.');
	});

	it('in Microsoft’s form, without a server’s name', async () => {
		const own = await about(
			'Received: from A.prod.exchangelabs.com (2603:10a6:208::1) by B.prod.exchangelabs.com with HTTPS; Sat, 2 Jan 2027 04:10:12 +0000', 'Received: from C.prod.protection.outlook.com (2603:10a6:10::5a) by A.outlook.office365.com (2603:10a6:10::25) with Microsoft SMTP Server (version=TLS1_2); Sat, 2 Jan 2027 04:10:09 +0000',
			'Authentication-Results: spf=pass (sender IP is 203.0.113.7)', ' smtp.mailfrom=bank.example; dkim=none (message not signed)', ' header.d=none;dmarc=bestguesspass action=none header.from=bank.example;compauth=pass reason=109',
			'Received: from mail.bank.example (203.0.113.7) by C.mail.protection.outlook.com (10.152.20.96) with Microsoft SMTP Server; Sat, 2 Jan 2027 04:10:08 +0000', from
		);
		expect(own).toMatchObject({ state: 'confirmed', provider: 'outlook.com', handed: { ip: '203.0.113.7' } });
		expect(own.rows.map(({ method, good, text: said }) => [method, good, renderMessage(said)])).toEqual([
			['spf', true, 'The owner of bank.example lets this server send mail.'], ['dkim', null, 'The mail isn’t signed.'], ['dmarc', true, 'The server or the signature belongs to bank.example, the sender in From.'], ['compauth', true, 'Microsoft found nothing wrong with the sender.']
		]);
	});

	it('and not because of lines that the mail brought along', async () => {
		const own = await about(taken, 'Received: from mail.bank.example ([192.0.2.1]) by mx.google.com with ESMTPS; Sat, 2 Jan 2027 04:10:05 +0000', 'Authentication-Results: mx.google.com; dkim=pass header.d=bank.example; dmarc=pass header.from=bank.example', from);
		expect(own).toMatchObject({ state: 'unknown', rows: [], claims: [{ method: 'dkim' }, { method: 'dmarc' }] });
		expect(signs(own)).toEqual(['claims']);
	});
});

describe('says what doesn’t fit', () => {
	it('in the addresses', async () => {
		expect(signs(await about('From: A <a@bank.example>', 'Reply-To: a@mail.bank.example'))).toEqual([]);
		const reply = await about('From: A <a@bank.example>', 'Reply-To: "A" <bank@gmail.com>');
		expect(reply.signs.map((sign) => renderMessage(sign.text))).toEqual(['Answers don’t go to bank.example, but to gmail.com.']);
		expect(signs(await about('From: "service@bank.example" <a@other.example>'))).toEqual(['name']);
		expect(signs(await about('From: "a@bank.example" <a@bank.example>'))).toEqual([]);
		expect(signs(await about('From: A <a@bank.example>, B <b@other.example>'))).toEqual(['two']);
		for (const odd of ['b\u0430nk', '\u0261oogle', 'xn--bnk-5cd']) expect(signs(await about(`From: A <a@${odd}.example>`)), odd).toEqual(['letters']);
		// Without quotes, mail apps show the first address and send to the second.
		const shown = await about('From: service@bank.example <a@other.example>');
		expect([shown.domain, signs(shown)]).toEqual(['other.example', ['name']]);
		expect(signs(await about('From: a@bank.example', 'Subject: Pay now', 'Subject: News'))).toEqual(['twice']);
		expect((await about('From: =?UTF-8?B?QmFua+KAriBtb2M=?= <a@gmail.com>')).parties[0]!.text).toBe('Bank moc <a@gmail.com>');
		expect((await about('From: A <a@gmail.com>')).free).toBe(true);
	});

	it('in the times', async () => {
		const line = (time: string) => `Received: from a.example ([203.0.113.1]) by mx.b.example; Sat, 2 Jan 2027 ${time} +0000`;
		expect(signs(await about(line('04:10:08'), line('04:12:00'), 'From: a@b.example'))).toEqual([]);
		expect(signs(await about(line('04:10:08'), line('09:12:00'), 'From: a@b.example'))).toEqual(['clock']);
		expect(signs(await about(line('04:10:08'), 'Date: Mon, 4 Jan 2027 10:00:00 +0000', 'From: a@b.example'))).toEqual(['clock']);
	});

	it('in the signature', async () => {
		const sign = (tags: string, body: string) => about(`DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=x.example; s=a; ${tags} b=AA==`, 'From: a@x.example', 'To: b@x.example', '', body);
		// The sums of "Text" with and without the end of its line.
		const [line, word] = ['bh=gg/FhUFa+9XzLrJSR/oNATmgr5VjzvtvKz2dM6K9U/k=;', 'bh=cZiMTY4IA7pFGfCyhkwTMcFKGJC/hpTiUTeRd7/ttcM=;'];
		const first = await sign(`h=from; ${line}`, 'Text\n');
		expect([first.whole, first.same, signs(first)]).toEqual([true, [true], []]);
		expect(signs(await sign(`h=from; l=4; ${word}`, 'Text and more\n'))).toEqual(['part']);
		expect(signs(await sign(`h=to; ${line}`, 'Other\n'))).toEqual(['changed', 'loose']);
		// A part of the text is easily lost in the clipboard.
		const copied = await analyse(mailOf(`DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=x.example; s=a; h=from; ${line} b=AA==`, 'From: a@x.example', 'To: b@x.example', '', 'Te'), true);
		expect([copied.pasted, copied.same, signs(copied)]).toEqual([true, [false], []]);
	});
});

it('reads the scores of spam filters', () => {
	const scores = (...lines: string[]) => scoresIn(mailOf(...lines).headers).map(({ name, score, limit, spam, text: said }) => [name, score, limit, spam, said].join(' '));
	expect(scores('X-Forefront-Antispam-Report: CIP:203.0.113.7;CTRY:US;LANG:en;SCL:8;SRV:;SFV:SPM;H:a;CAT:PHSH;', 'X-Microsoft-Antispam: BCL:7;')).toEqual(['Microsoft 365 8 9 true Phishing', 'Microsoft 365 7 9  Mass mail']);
	expect(scores('X-Forefront-Antispam-Report: CIP:1.2.3.4;SCL:1;SFV:NSPM;CAT:NONE;')).toEqual(['Microsoft 365 1 9 false Not spam']);
	expect(scoresIn(mailOf('X-Spam-Status: Yes, score=7.1 required=5.0 tests=[BAYES_99=3.5,', ' X=1] autolearn=no version=4').headers)).toMatchObject([{ name: 'SpamAssassin', score: '7.1', limit: '5.0', spam: true, details: 'BAYES_99=3.5, X=1' }]);
	expect(scores('X-Spamd-Result: default: False [1.20 / 15.00]; MID_RHS(0.50)[]; R_SPF_FAIL(1.00)[-all:c];')).toEqual(['Rspamd 1.20 15.00 false Not spam']);
	expect(scores('X-Spam-Score: -1', 'X-Spam-Flag: NO')).toEqual(['X-Spam -1  false Not spam']);
	expect(scores(`X-Proofpoint-Spam-Details: rule=a policy=b spamscore=99 classifier=spam`, `X-Proofpoint-Spam-Info: ${'aB3/'.repeat(40)}`, 'X-Virus-Scanned: ClamAV')).toEqual(['Proofpoint 99 100 true Spam', 'X-Virus-Scanned    ']);
});

it('says that it didn’t look at everything', async () => {
	expect(signs(await about('From: a@b.example', ...Array.from({ length: 2100 }, () => 'X-A: b')))).toEqual(['unseen']);
	const many = await about('From: a@b.example', ...Array.from({ length: 2000 }, () => 'DKIM-Signature: v=1; a=rsa-sha256; d=b.example; s=a; h=from; bh=AA==; b=AA=='), '', 'x'.repeat(2_000_000));
	expect([many.signatures.length, signs(many).includes('unseen')]).toEqual([20, true]);
});

it('doesn’t take long for headers that are written to keep it busy', async () => {
	const began = performance.now();
	for (const own of [`Received: from ${'a '.repeat(200_000)}`, `Received: ${'from a by b with '.repeat(20_000)}`, `Received: ${'('.repeat(300_000)}`, `Received: from ${'a.'.repeat(100_000)}`, `Authentication-Results: ${'a=b (;) '.repeat(50_000)}`, `From: ${'"a" <b@c>, '.repeat(50_000)}`, `From: ${'<'.repeat(200_000)}`, `DKIM-Signature: ${'a=b;'.repeat(100_000)}`, `X-Spam-Status: Yes tests=${'a '.repeat(200_000)}`, `X-Forefront-Antispam-Report: ${'A'.repeat(200_000)}`, `X-Spamd-Result: ${'A'.repeat(200_000)}`, `X-Proofpoint-Spam-Details: ${'a'.repeat(200_000)}`, `X-My-Spam: ${'a'.repeat(200_000)}`, `Authentication-Results: a; ${'b=c "'.repeat(50_000)}`, `Authentication-Results: a; b=c ${' ('.repeat(50_000)}`, `Authentication-Results: a; b=c x="${'\\"'.repeat(50_000)}`, `Received-SPF: pass (${'a) '.repeat(50_000)}`, `Date: ${'1 Jan '.repeat(50_000)}`, 'Received: by a\n'.repeat(50_000), `Subject: ${'=?UTF-8?B?QQ==?= '.repeat(50_000)}`, `From: "${'a@'.repeat(100_000)}" <a@b.c>`]) await about('Received: by x', own, 'To: a');
	expect(performance.now() - began).toBeLessThan(10_000);
}, 60_000);
