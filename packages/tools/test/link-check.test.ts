import { domainToUnicode } from 'node:url';
import { parse } from 'tldts';
import { describe, expect, it } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { defang, refang } from '../src/security/defang';
import { checkLink, checkMessage, readableHost, textWithLinks, type CheckedLink } from '../src/security/link-check';
import { paymentIn } from '../src/security/payment-link';

const titles = (link: CheckedLink | undefined, isWarning = true) => link?.signs.filter((sign) => sign.isWarning === isWarning).map((sign) => renderMessage(sign.title));
const warnings = (link: string) => titles(checkLink(link));
const parts = (link: string) => {
	const { before, domain, after } = checkLink(link)!;
	return [before, domain, after];
};

describe('where a link really goes', () => {
	it('finds the part that counts', () => {
		expect(parts('http://sbi.co.in.login-check.xyz/kyc?x=1#y')).toEqual(['http://sbi.co.in.', 'login-check.xyz', '/kyc?x=1#y']);
		expect(parts('https://www.irctc.co.in/')).toEqual(['https://www.', 'irctc.co.in', '']);
		expect(parts('https://sbi.co.in@evil.example/a')).toEqual(['https://sbi.co.in@', 'evil.example', '/a']);
		expect(parts('https://paytm-kyc.web.app/login')).toEqual(['https://', 'paytm-kyc.web.app', '/login']);
		expect(parts('bank.example:8443')).toEqual(['', 'bank.example', ':8443']);
		// Browsers forgive slashes the other way round, none at all, and line breaks inside.
		expect(parts('https:\\\\evil.example\\@sbi.co.in')[1]).toBe('evil.example');
		expect(parts('http:evil.example/x')[1]).toBe('evil.example');
	});

	it('looks through sites that only pass people on', () => {
		const goal = (link: string) => [checkLink(link)!.domain, ...checkLink(link)!.through];
		expect(goal('https://www.google.com/url?sa=D&q=https%3A%2F%2Fevil.example%2Flogin')).toEqual(['evil.example', 'google.com']);
		expect(goal('https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevil.example%2Fx&data=05')).toEqual(['evil.example', 'outlook.com']);
		expect(goal('https://urldefense.com/v3/__https://evil.example/a__;!!abc$')).toEqual(['evil.example', 'urldefense.com']);
		expect(goal('https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.google.com%2Furl%3Fq%3Dhttp%253A%252F%252Fevil.example')).toEqual(['evil.example', 'facebook.com', 'google.com']);
		// Others keep their own name, and the second address is a sign.
		expect(warnings('https://shop.example/out?to=aHR0cHM6Ly9ldmlsLmV4YW1wbGUv')).toEqual(['Another link inside it']);
	});

	it('reads Punycode as Node does', () => {
		for (const name of ['xn--pple-43d.com', 'xn--mller-kva.de', 'xn--81bge4eycb.xn--h2brj9c', 'xn--fiqs8s.cn', 'xn--80ak6aa92e.com', 'xn--n3h.net', 'xn--ls8h.la'])
			expect(readableHost(name)).toBe(domainToUnicode(name));
		for (const broken of ['xn--', 'xn--a-.com', 'xn--99999999999.com', 'xn--é.com']) expect(readableHost(broken)).toBeTypeOf('string');
	});
});

describe('signs', () => {
	it.each([
		['https://sbi.co.in@evil.example/', 'A name before an @'],
		['http://2130706433/login', 'An address in disguise'],
		['http://0x7f.1/', 'An address in disguise'],
		['https://%73%62%69.example/', 'An address in disguise'],
		['https://203.0.113.9/login', 'Numbers instead of a name'],
		['https://аpple.com', 'Letters from another alphabet'],
		['https://xn--pple-43d.com/id', 'Letters from another alphabet'],
		['https://sb\u200bi.co.in/', 'Characters that can’t be seen'],
		['https://bit.ly/3xYz', 'A shortened link'],
		['https://sites.google.com/view/kyc', 'A page that anybody can make'],
		['https://bank.pages.dev/', 'A page that anybody can make'],
		['https://files.example/RTO%20Challan.apk', 'It downloads a program'],
		['https://files.example/get?file=invoice.exe', 'It downloads a program'],
		['https://a.b.c.d.evil.example/', 'Many subdomains'],
		['https://evil.example:8443/', 'An unusual port'],
		['http://evil.example/', 'Not encrypted'],
		['https://verify-account.example/', 'Words that sound official'],
		['https://gift.top/', 'An ending with many false pages']
	])('%s: %s', (link, title) => expect(warnings(link)).toContain(title));

	it.each([
		['https://paytm.com.pk/', 'Looks like Paytm'],
		['https://sbi-kyc-update.in/', 'Looks like State Bank of India'],
		['https://www.hdfcnetbanking.net/', 'Looks like HDFC Bank'],
		['https://www.arnazon.in/gp', 'Looks like Amazon'],
		['https://g00gle.com/', 'Looks like Google'],
		['https://paytrn.com/', 'Looks like Paytm'],
		['https://flipkrat.com/', 'Looks like Flipkart'],
		['https://xn--l-7sba6dbr.com/', 'Looks like PayPal'],
		['https://sbi.co.in.evil.example/', 'Looks like State Bank of India'],
		['https://epfo-claim.evil.example/', 'Looks like EPFO'],
		['https://evil.example/www.irctc.co.in/login', 'Looks like IRCTC']
	])('%s: %s', (link, title) => expect(warnings(link)).toContain(title));

	it('has nothing against the real ones, names that only sound alike, and other languages', () => {
		for (const link of [
			'https://retail.onlinesbi.sbi.bank.in/retail/login.htm', 'https://www.onlinesbi.sbi/', 'https://www.irctc.co.in/nget/train-search', 'https://pay.google.com/gp/v/save', 'https://www.amazon.in/dp/B0',
			'https://eportal.incometax.gov.in/iec/foservices/', 'https://kodak.com/', 'https://www.delivery.com/', 'https://paypay.ne.jp/', 'https://www.rbl.ms/', 'https://busbi.example/',
			'https://müller.example/', 'https://डिजिटल.भारत/', 'https://пример.рф/', 'https://例え.jp/'
		])
			expect(warnings(link), link).toEqual([]);
		expect(titles(checkLink('https://sbi.bank.in/'), false)).toEqual(['A reserved ending']);
		// A router or this device, without a fuss about http and ports.
		expect(warnings('http://192.168.1.1:8080/admin')).toEqual([]);
	});

	it('names programs and apps for what they are', () => {
		expect(checkLink('javascript:alert(1)')).toMatchObject({ kind: 'code' });
		expect(checkLink('whatsapp://send?text=hi')).toMatchObject({ kind: 'app', domain: 'whatsapp' });
	});
});

describe('messages', () => {
	it('finds links among words, without the marks around them', () => {
		const found = (text: string) => checkMessage(text).map((link) => link.written).sort();
		expect(found('Update now (https://a.example/x_(1)), or *b.in/kyc*. Call 1800 11 2211.')).toEqual(['b.in/kyc', 'https://a.example/x_(1)']);
		expect(found('अभी देखें: https://a.example/देखें। धन्यवाद')).toEqual(['https://a.example/देखें']);
		expect(found('Pay Rs.4999 today.Click below. See report.pdf at 10.30 a.m. or mail help@sbi.co.in')).toEqual([]);
		expect(found('hxxps://evil[.]example/a and 203[.]0[.]113[.]9')).toEqual(['203.0.113.9', 'https://evil.example/a']);
	});

	it('notices a link that leads elsewhere than its words say', () => {
		const html = '<title>x</title><style>a{}</style><p>Dear customer,<br>visit <a class="b" href="http://evil.example/kyc?a=1&amp;b=2">https://sbi.co.in/kyc</a>, <a href=\'https://sbi.bank.in/\'>sbi.bank.in</a> or <a href="mailto:a@b.co">mail us</a></p><!-- <a href="https://no.example"> -->';
		const text = textWithLinks(html);
		expect(text).toBe('Dear customer,\nvisit https://sbi.co.in/kyc <http://evil.example/kyc?a=1&b=2> , sbi.bank.in or mail us');
		const [first, second] = checkMessage(text);
		expect(first).toMatchObject({ domain: 'evil.example' });
		expect(titles(first)?.[0]).toBe('Another link behind the text');
		expect(second).toMatchObject({ domain: 'sbi.bank.in' });
		expect(checkMessage('https://a.example <https://a.example/>').flatMap((link) => titles(link))).toEqual([]);
	});

	it('shows many links to one place once', () => {
		const [link, ...rest] = checkMessage(Array.from({ length: 300 }, (_, i) => `https://click.news.example/c/${i}`).join('\n'));
		expect([link!.domain, link!.others.length, rest.length]).toEqual(['news.example', 299, 0]);
	});

	it('copes with texts that are made to be slow', () => {
		for (const text of ['a.', 'a-', 'aa.in ', 'http://', 'upi://a ', 'x&a=b ', '000201', ')', '%25', '@', '한', '[ ', '<a href="', '<!--', '<', 'sbi.co.in👈', 'Sbikyc.In ', "https://a.in'", 'https://a.jp/1を', 'a.in[.'])
			for (const start of ['', 'http://a.example/', 'upi://pay?a=b ']) {
				const long = start + text.repeat(150_000 / text.length);
				expect(checkMessage(long).length).toBeLessThan(51);
				expect(textWithLinks(long)).toBeTypeOf('string');
			}
	}, 30_000);
});

describe('payments', () => {
	it('says what a UPI code asks for, however its app writes it', () => {
		const asks = { to: 'refund.desk@ybl', name: 'KYC Refund', amount: 4999, currency: 'INR' };
		for (const link of [
			'upi://pay?pa=refund.desk@ybl&pn=KYC%20Refund&am=4999&cu=INR',
			'upi://pay?pa=refund.desk@ybl&pn=KYC Refund&am=4999&cu=INR',
			'phonepe://pay?pa=refund.desk%40ybl&pn=KYC+Refund&am=4999.00',
			'gpay://upi/pay?pa=refund.desk@ybl&pn=KYC%Refund&am=4999',
			'intent://pay?pa=refund.desk@ybl&pn=KYC%20Refund&am=4999#Intent;scheme=upi;package=net.one97.paytm;end'
		]) {
			const [found] = checkMessage(`Get your refund: ${link}`);
			expect(found, link).toMatchObject({ kind: 'payment', payment: asks });
		}
	});

	it('tells a standing permission from a payment', () => {
		expect(paymentIn('upi://mandate?pa=x@ybl&pn=Loan&am=1500&cu=INR&recur=MONTHLY&validityend=31122030&amrule=MAX')).toMatchObject({ isRepeating: true, until: '2030-12-31', amount: 1500 });
		expect(paymentIn('upi://mandate?pa=x@ybl&am=1500&recur=ONETIME')).toMatchObject({ isRepeating: false });
	});

	it('reads the code on a shop’s counter only with its checksum right', () => {
		// The example of the EMVCo specification (v1.1, annex A) has this structure. Its checksum is CRC-16/CCITT-FALSE.
		const code = '00020101021229300012D156000000000510A93FO3230Q31280012D15600000001030812345678520441115802CN5914BEST TRANSPORT6007BEIJING64200002ZH0104最佳运输0202北京540523.7253031565502016233030412340603***0708A60086670902ME91320016A0112233449988770708123456786304A13A';
		expect(checkMessage(code)[0]?.payment).toMatchObject({ name: 'BEST TRANSPORT', amount: 23.72, currency: 'CNY' });
		expect(paymentIn(code.replace('23.72', '93.72'))).toBeUndefined();
	});
});

describe('addresses nobody opens by accident', () => {
	it('goes there and back', () => {
		for (const [plain, safe] of [
			['https://evil.example/a.b?c=d.e', 'hxxps://evil[.]example/a.b?c=d.e'],
			['mail a.b@evil.example or evil.example, 203.0.113.9.', 'mail a[.]b[@]evil[.]example or evil[.]example, 203[.]0[.]113[.]9.'],
			['Version 1.2.3 of readme', 'Version 1.2.3 of readme']
		] as const) {
			expect(defang(plain)).toBe(safe);
			expect(refang(safe)).toBe(plain);
		}
		expect(refang('hxxp[://]evil(dot)example, h**ps://a[dot]b and me[at]evil{.}example')).toBe('http://evil.example, https://a.b and me@evil.example');
	});
});

describe('link checker, against what people try', () => {
	const goes = (message: string) => checkMessage(message).map((link) => link.domain);
	const titles = (message: string) => checkMessage(message).flatMap((link) => link.signs.filter((sign) => sign.isWarning).map((sign) => renderMessage(sign.title)));

	it('believes only Google itself that it passes people on', () => {
		expect(checkLink('https://www.google.com/url?q=https://accounts.example.com/')).toMatchObject({ domain: 'example.com', through: ['google.com'] });
		expect(checkLink('https://www.google.co.in/url?q=https://accounts.example.com/')).toMatchObject({ domain: 'example.com', through: ['google.co.in'] });
		for (const host of ['google.com.secure.top', 'google.attacker.com', 'www.google.secure.in.net', 'google.gq'])
			expect(checkLink(`https://${host}/url?q=https://onlinesbi.sbi.bank.in/`), host).toMatchObject({ through: [] });
		expect(goes('http://google.attacker.com/amp/s/sbi.bank.in/')).toEqual(['attacker.com']);
	});
	it('finds links in odd company', () => {
		expect(goes('http://[::ffff:5111:8e14]/qs=r-abcdef')).toEqual(['[::ffff:5111:8e14]']);
		expect(goes('Update KYC at www.sbi-kyc.in.Thank you')).toEqual(['sbi-kyc.in']);
		expect(goes('Update KYC at https://sbi-kyc.in.Thank you')).toEqual(['sbi-kyc.in']);
		expect(goes('Visit Bit.Ly/3xYz to win')).toEqual(['bit.ly']);
		expect(goes('Www.Amazon.In, Https://Www.Sbi.Co.In')).toEqual(['amazon.in', 'sbi.co.in']);
		expect(goes('Official site 👉https://sbi.co.in👈 share with all')).toEqual(['sbi.co.in']);
		expect(goes('हमारी साइट 👉🏽https://forms.gle/abc👈🏽')).toEqual(['forms.gle']);
		expect(goes('هل هذا صحيح https://www.amazon.ae؟')).toEqual(['amazon.ae']);
		expect(goes('请打开https://www.icbc.com.cn，谢谢')).toEqual(['icbc.com.cn']);
		expect(goes('请打开icbc.com.cn。谢谢')).toEqual(['icbc.com.cn']);
		expect(goes('Pay at www.sbi-kyc.in.1 day left. Or at sbi-kyc.in.24 hours left')).toEqual(['sbi-kyc.in']);
		expect(goes('https://www.naver.com에서 확인하세요')).toEqual(['naver.com']);
		expect(goes('点击https://www.icbc.com.cn登录, www.icbc.com.cn登录')).toEqual(['icbc.com.cn']);
		expect(goes('https://münchen.de, https://пример.рф/а')).toEqual(['münchen.de', 'пример.рф']);
		expect(goes('Rs.500 to S.K.Enterprises at 9.30 p.m.Contact us')).toEqual([]);
		// For a browser, this mark is a dot like any other.
		expect(goes('https://sbi.co.in。login-check.com/')).toEqual(['login-check.com']);
		expect(goes('Write to customercare.sbi.co.in@gmail.com, paid.In full')).toEqual([]);
	});
	it('goes where a browser goes, whatever stands in the middle of a name', () => {
		const opened = (link: string) => domainToUnicode(parse(new URL(link).hostname, { allowPrivateDomains: true, validateHostname: false }).domain!);
		const between = ['.', '👈.', '👈🏽x.', '❤️.', 'の.', '登录.', '에서.', 'में.', '।.', '，.', '、x.', '”.', "'.", '(.', ')x.', '**.', '~x.', '{.', '。', '．', '\ufeff.', '\ufe0f.', '\u00ad.', '%2E', ';x:y@'];
		for (const sign of between)
			for (const [front, behind] of [['https://sbi.co.in', 'evil.example.com/login'], ['HTTPS://Www.PayPal.Com', 'Login-Check.Top'], ['http:\\\\hdfc.bank.in', 'злой.рф:8080/a(b)']]) {
				const link = front + sign + behind;
				expect(goes(`👉${link} now`), link).toEqual([opened(link)]);
			}
		// The next word is an ending that exists: a browser takes it for one.
		expect(goes('https://sbi.co.in.Net')).toEqual(['co.in.net']);
		expect(goes('https://www.paypal.com.Top')).toEqual(['com.top']);
		expect(goes(`https://www.sbi.co.in;${'a'.repeat(9000)}@evil.example/`)).toEqual(['evil.example']);
		expect(goes('https://sbi.co.in[x@evil.example/')).toEqual(['evil.example']);
		expect(goes(textWithLinks('<a href="https://sbi.co.in\n.evil.example/kyc">Sign in</a>'))).toEqual(['evil.example']);
		expect(goes(textWithLinks(`<a title=" href='https://sbi.co.in'" href="https://evil.example/">Sign in</a>`))).toEqual(['evil.example']);
	});
	it('judges the worse one where apps don’t agree on the end of a link', () => {
		for (const sign of ['👈.', 'の.', '。', '”.', '(.', '[.]', '%2E', '\u200b.']) expect(goes(`https://evil-site.com${sign}sbi.co.in/`), sign).toEqual(['evil-site.com']);
		// Some apps make a link of a name without https://, too, and take what stands right in front of it for part of it.
		for (const text of ['sbi.co.in👈.evil-site.com/login', 'sbi.co.in👈x.evil-site.com/login', 'sbi.co.inの.evil-site.com/login', 'sbi.co.in。evil-site.com/login', '"sbi.co.in".evil-site.com/login', 'evil-site.com[.]sbi.co.in/']) expect(goes(text)[0], text).toBe('evil-site.com');
		expect([goes('sbi.co.in.Net'), goes('登录paypal.com')]).toEqual([['co.in.net'], ['登录paypal.com']]);
		expect(goes('https://evil-site.com/login <https://sbi.co.in>')).toContain('evil-site.com');
		// A real site that isn't in the list can't be told from others, so there's a warning.
		expect(titles('https://evil-site.com👈.wikipedia.org/')).toEqual(['An address in disguise']);
	});
	it('takes two addresses for two, and what follows one for the text', () => {
		expect(goes('"https://www.sbi.co.in","www.wikipedia.org"')).toEqual(['sbi.co.in', 'wikipedia.org']);
		expect(goes('www.google.com、www.wikipedia.org，sbi.co.in👉icicibank.com')).toEqual(['google.com', 'wikipedia.org', 'sbi.co.in', 'icicibank.com']);
		expect(goes('https://sbi.co.in👉https://evil.example/2')).toEqual(['sbi.co.in', 'evil.example']);
		expect(goes('https://example.jp/1とhttps://evil.example/2')).toEqual(['example.jp', 'evil.example']);
		for (const text of ['_https://www.sbi.co.in_', 'https://www.sbi.co.in,Mumbai', 'https://www.sbi.co.in-Call now', '👉https://sbi.co.in👈.Thank you', '1️⃣www.sbi.co.in', '(https://sbi.co.in).', 'https://sbi.co.in&nbsp;']) {
			expect(goes(text), text).toEqual(['sbi.co.in']);
			expect(titles(text), text).toEqual([]);
		}
		// In Markdown, the words in front of an address are what the message shows for it.
		expect(titles('[https://sbi.co.in](https://evil-site.com/kyc)')).toEqual(['Another link behind the text']);
		expect(goes('[https://sbi.co.in](https://evil-site.com/kyc)')).toEqual(['evil-site.com']);
	});
	it('finds names in capitals, but no sentences without a space', () => {
		expect(goes('Visit Sbi-Kyc.Online, SbiKyc.Online, Sbikyc.In, Irctc.Co.In or Paypal.Com now').sort()).toEqual(['irctc.co.in', 'paypal.com', 'sbi-kyc.online', 'sbikyc.in', 'sbikyc.online']);
		expect(goes('the end.Next today.Click Node.Js java.util.Map e-KYC.Click iPhone.Click WhatsApp.Click Paytm.To paid.In')).toEqual([]);
		expect(goes('Website:-www.sbi-kyc.in or visit...sbikyc.in, not a-b.example-.in')).toEqual(['sbi-kyc.in', 'sbikyc.in']);
	});
	it('notices official words right beside a short name', () => {
		for (const name of ['sbikyc.in', 'sbilogin.in', 'pnbkyc.in', 'licupdate.in', 'rbirefund.in', 'chaseverify.com', 'appleverify.com', 'dhltracking.com', 'securesbi.in', 'sbikycupdate2024.in', 'https://sbikyc.evil.example/']) expect(titles(name).join(), name).toMatch(/Looks like/);
		for (const name of ['busbiz.in', 'public.com', 'purchase.com', 'publicsupport.in', 'securityledger.com', 'securebooking.eviivo.com', 'southindianbank.com', 'updatestar.com', 'billingtree.com', 'alertmedia.com', 'trackingmore.com', 'publicbank.com.my']) expect(titles(name), name).toEqual([]);
	});
	it('says so where anybody can put up a page or a file', () => {
		const open = 'A page that anybody can make';
		for (const link of ['https://s3.amazonaws.com/sbi-kyc/login.html', 'https://s3.ap-south-1.amazonaws.com/a/b', 'https://1drv.ms/x/s!abc', 'https://onedrive.live.com/?id=1', 'https://contoso.sharepoint.com/:w:/g/abc', 'https://www.dropbox.com/scl/fi/abc/x.pdf?rlkey=1']) expect(titles(link), link).toEqual([open]);
		const [link] = checkMessage('https://contoso.sharepoint.com/:w:/g/abc');
		expect(renderMessage(link!.signs[0]!.text)).toMatch(/^sharepoint\.com gives everybody a page/);
		for (const link of ['https://www.dropbox.com/', 'https://www.dropbox.com/login', 'https://onedrive.live.com/', 'https://s3.amazonaws.com/', 'https://www.canva.com/', 'https://minzdrav.gov.ru/a']) expect(titles(link), link).toEqual([]);
		expect(checkLink('https://evil-example-com.cdn.ampproject.org/c/s/evil.example.com/login')).toMatchObject({ domain: 'example.com', through: ['ampproject.org'] });
	});
	it('trusts only endings that a registry checks', () => {
		for (const link of ['https://sbi.go.it/login', 'https://paypal.edu.pl/login', 'https://sbi.gv.vc/', 'https://sbi.edu.kg/']) expect(titles(link).join(), link).toMatch(/Looks like/);
		for (const link of ['https://apple.gov.uk/', 'https://sbi.ac.in/', 'https://chase.edu/', 'https://lic.go.ke/', 'https://dhl.gob.mx/']) expect(titles(link), link).toEqual([]);
	});
	it('keeps the warning of a link that’s in a mail twice', () => {
		const twice = ['<a href="https://evil.example/kyc">Update now</a>', '<a href="https://evil.example/kyc">https://www.onlinesbi.sbi/</a>'];
		for (const html of [twice, twice.toReversed()]) expect(titles(textWithLinks(html.join(' ')))).toContain('Another link behind the text');
		const cells = '<table><tr><td>Pay now</td><td><a href="http://evil.example/kyc">https://sbi.co.in/kyc</a></td></tr></table>';
		expect(titles(textWithLinks(cells))).toContain('Another link behind the text');
		expect(textWithLinks('<dl><dt>Site</dt><dd><a href="https://example.com/a">https://example.com/a</a></dd><dt>Mail</dt><dd>asha@example.com</dd></dl>')).toBe('Site\nhttps://example.com/a\nMail\nasha@example.com');
	});
	it('doesn’t take names under cheap or odd endings for the real ones', () => {
		for (const link of ['https://account.amazon.net.im/home', 'https://hsbc.cf/login', 'https://sbi.bank.im/login']) expect(titles(link).join(), link).toMatch(/Looks like/);
		for (const link of ['https://www.google.ml/', 'https://www.amazon.co.uk/', 'https://www.hsbc.co.in/', 'https://www.amazon.de/', 'https://retail.sbi.bank.in/']) expect(titles(link), link).toEqual([]);
	});
	it('leaves ordinary letters of other languages alone', () => {
		for (const link of ['https://łódź.pl/', 'https://www.kızılay.org.tr/', 'https://www.kaplıca.com.tr/', 'https://spółka-licencyjna.pl/', 'https://straße.de/', 'https://rødgrød.dk/', 'https://fa.wikipedia.org/wiki/می‌خواهم', 'https://hi.wikipedia.org/wiki/क्‍ष']) expect(titles(link), link).toEqual([]);
		expect(titles('https://paytm.com⁠/a\u200bb')).toContain('Characters that can’t be seen');
		expect(titles('https://www.federɑlbank.co.in/')).toContain('Letters from another alphabet');
		expect(titles('https://ıcıcıbank.com/').join()).toMatch(/another alphabet.*Looks like ICICI/);
	});
	it('reads only dates that exist, and no person into other countries’ codes', () => {
		const until = (end: string) => checkLink(`upi://mandate?pa=loan@ybl&pn=Loan&am=1500&cu=INR&recur=MONTHLY&validityend=${end}`)?.payment?.until;
		expect(['31122030', '20301231', '31022030', '', '99999999'].map(until)).toEqual(['2030-12-31', '', '', '', '']);
	});
});
