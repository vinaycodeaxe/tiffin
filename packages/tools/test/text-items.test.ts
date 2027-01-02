import { describe, expect, it } from 'vitest';
import { itemsIn, safely } from '../src/lib/text-items';
import { KINDS, type Kind } from '../src/lib/text-kinds';

const only = (text: string, kind: Kind) => itemsIn(text).filter((item) => item.kind === kind).map((item) => item.text);
const sha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('items in a text', () => {
	it('finds each once, in the order of the text', () => {
		const notes = '(#Sun) #sun green@example.test, GREEN@example.test 2024-02-29 2023-02-29\nhttps://example.test/Page. https://EXAMPLE.test/Page https://example.test/page';
		expect(itemsIn(notes)).toEqual([
			{ kind: 'Hashtags', text: '#Sun', times: 2 },
			{ kind: 'Email addresses', text: 'green@example.test', times: 2 },
			{ kind: 'Domains', text: 'example.test', times: 5 },
			{ kind: 'ISO dates', text: '2024-02-29', times: 1 },
			{ kind: 'Web links', text: 'https://example.test/Page', times: 2 },
			{ kind: 'Web links', text: 'https://example.test/page', times: 1 }
		]);
		expect(itemsIn('')).toEqual([]);
	});
	it('finds links with everything that belongs to them, but none with a login', () => {
		const text = `https://reader:demo@example.test/p (see https://en.wikipedia.org/wiki/Tiffin_(meal)) https://example.test/?a=b&c=d#top, "https://youtu.be/x?v=1".
Also www.example.com/offer?id=5, http://localhost:8080/a and ftp://files.example.com/b; [a](https://example.org/a)`;
		expect(only(text, 'Web links')).toEqual(['https://en.wikipedia.org/wiki/Tiffin_(meal)', 'https://example.test/?a=b&c=d#top', 'https://youtu.be/x?v=1', 'www.example.com/offer?id=5', 'http://localhost:8080/a', 'https://example.org/a']);
		expect(only('bit.ly/3xYz, (t.me/asha) github.com/a/b.git and example.com, and/or 1.5/2 run.sh/x', 'Web links')).toEqual(['bit.ly/3xYz', 't.me/asha', 'github.com/a/b.git']);
		expect(only('`++http://a.example.com:443++` https://b.example.com/news/[our report] https://c.example.com/?f[x]=1 http://d.example.com', 'Web links')).toEqual(['http://a.example.com:443', 'https://b.example.com/news/', 'https://c.example.com/?f[x]=1', 'http://d.example.com']);
		expect(only(text, 'Email addresses')).toEqual([]);
		expect(only(text, 'Domains')).toEqual(['example.test', 'en.wikipedia.org', 'youtu.be', 'www.example.com', 'files.example.com', 'example.org']);
	});
	it('finds email addresses in lists and next to other letters', () => {
		const text = `Asha,asha@example.com,98765\nRavi<ravi.k+news@mail.example.co.in>;"meera@example.com"\nEmail:dev@example.org ईमेल:ram@example.in。联系li@example.cn\nmailto:team@example.net`;
		expect(only(text, 'Email addresses')).toEqual(['asha@example.com', 'ravi.k+news@mail.example.co.in', 'meera@example.com', 'dev@example.org', 'ram@example.in', 'li@example.cn', 'team@example.net']);
		expect(only('user:demo@example.test git@github.com:a/b.git https://example.com/?to=x@example.com a@b', 'Email addresses')).toEqual([]);
	});
	it('finds IP addresses, and no times, versions or numbers that are too large', () => {
		const text = 'src=10.0.0.5:443 dst=203.0.113.7, 198.51.100.0/24 [2001:db8::7]:80 2001:DB8:0::7 fe80::1%eth0 ::ffff:192.0.2.1 http://192.0.2.9/x http://[2001:db8::9]/';
		expect(only(text, 'IP addresses')).toEqual(['10.0.0.5', '203.0.113.7', '198.51.100.0/24', '2001:db8::7', 'fe80::1', '::ffff:192.0.2.1', '192.0.2.9', '2001:db8::9']);
		expect(only('12:30:45 v1.2.3.4 1.2.3.4.5 300.1.1.1 1.2.3 00:1a:2b:3c:4d:5e std::cafe a::b ::', 'IP addresses')).toEqual([]);
	});
	it('finds domains, and no file names or sentences without a space', () => {
		expect(only('Shop.Example.com, *.example.org or login.example.net:8443/x; पुणे.भारत and xn--80ak6aa92e.com', 'Domains')).toEqual(['shop.example.com', 'example.org', 'login.example.net', 'पुणे.भारत', 'xn--80ak6aa92e.com']);
		expect(only('run.sh setup.py readme.md libc.so photo.jpg index.html C:\\data.com\\x a/b.com end.Next 3.14 e.g. hello', 'Domains')).toEqual([]);
	});
	it('finds hashes and CVE numbers', () => {
		const text = `SHA256:${sha256.toUpperCase()} ${sha256} da39a3ee5e6b4b0d3255bfef95601890afd80709 d41d8cd98f00b204e9800998ecf8427e_x 12345678901234567890123456789012 ${sha256}0 CVE-2014-0160, cve\u20112014\u20110160 CVE-2021-44228 CVE-20-1`;
		expect(only(text, 'File hashes')).toEqual([sha256.toUpperCase(), 'da39a3ee5e6b4b0d3255bfef95601890afd80709', 'd41d8cd98f00b204e9800998ecf8427e']);
		expect(only(text, 'CVE numbers')).toEqual(['CVE-2014-0160', 'CVE-2021-44228']);
	});
	it('leaves out what belongs to the text around', () => {
		expect(only('<a href="https://example.com/a?x=1&amp;y=2">Hi</a> color:#ff0000 #1a2b3c #एकता #facade', 'Web links')).toEqual(['https://example.com/a?x=1&y=2']);
		expect(only('color:#ff0000; #1a2b3c #एकता #facade #123456', 'Hashtags')).toEqual(['#एकता', '#facade', '#123456']);
		expect(itemsIn('_www.example.net_, **https://example.org/a_b** and _https://example.com/x_. _asha@example.com_').map((item) => item.text)).toEqual(['www.example.net', 'www.example.net', 'https://example.org/a_b', 'example.org', 'https://example.com/x', 'example.com', 'asha@example.com']);
		expect(only('_dmarc.example.com', 'Domains')).toEqual(['_dmarc.example.com']);
		expect(only('网站：https://example.cn/路径，电话。देखो example.in/मेनू।फिर', 'Web links')).toEqual(['https://example.cn/路径', 'example.in/मेनू']);
		expect(itemsIn('日期2027-01-02，地址203.0.113.7和2001:db8::7，编号CVE-2014-0160。').map((item) => item.text)).toEqual(['2027-01-02', '203.0.113.7', '2001:db8::7', 'CVE-2014-0160']);
		expect(only('hxxp://a.example[.com/x b.example.]net', 'Domains')).toEqual(['a.example.com', 'b.example.net']);
	});
	it('takes commas in a table for the borders of its cells', () => {
		const csv = 'page,visits,contact\nhttps://example.com/p,12,asha@example.com\n"https://example.com/@12.9,77.5,15z",7,"Rao, Ravi <ravi@example.com>"';
		expect(only(csv, 'Web links')).toEqual(['https://example.com/p', 'https://example.com/@12.9,77.5,15z']);
		expect(only(csv, 'Email addresses')).toEqual(['asha@example.com', 'ravi@example.com']);
		expect(only('a;b\r\nhttps://example.com/x;li@example.cn', 'Web links')).toEqual(['https://example.com/x']);
		expect(only('See https://example.com/a-1,00.html, please.\nThanks', 'Web links')).toEqual(['https://example.com/a-1,00.html']);
		expect(only('https://a.example.com/x,https://b.example.com/y;http://c.example.com|https://web.archive.org/web/2020/https://d.example.com/', 'Web links')).toEqual(['https://a.example.com/x', 'https://b.example.com/y', 'http://c.example.com', 'https://web.archive.org/web/2020/https://d.example.com/']);
		expect(only('{"url":"https:\\/\\/example.com\\/a","to":"x@example.com"}', 'Web links')).toEqual(['https://example.com/a']);
	});
	it('finds phone numbers, and no other long numbers', () => {
		const text = 'Asha: +91 98765 43210, office 022-2345 6789 or 9876543210. Order no. 123456789012, 2024-01-26, 203.0.113.17, https://example.com/9876543211 d41d8cd98f00b204e98009987654321f CVE-2014-0160 CVE-2017-11882';
		expect(only(text, 'Phone numbers')).toEqual(['+91 98765 43210', '022-2345 6789']);
		expect(only('Asha\t9876543210\t29ABCDE1234F1Z5\nRavi\t9876543211\t\n', 'Phone numbers')).toEqual(['9876543210', '9876543211']);
		expect(only('name,phone,id\nAsha,9876543210,29ABCDE1234F1Z5\nRavi,9876543211,7', 'Phone numbers')).toEqual(['9876543210', '9876543211']);
	});
	it('reads addresses that were written safely, and writes them like that', () => {
		const text = `hxxps://login[.]example[.]com/a?b=1 198[.]51[.]100[.]7 asha(at)example(dot)org evil[.]example[.]net 2024-01-26 #sun`;
		const items = itemsIn(text);
		expect(items.map((item) => item.text)).toEqual(['https://login.example.com/a?b=1', 'login.example.com', '198.51.100.7', 'asha@example.org', 'example.org', 'evil.example.net', '2024-01-26', '#sun']);
		expect(items.map(safely)).toEqual(['hxxps://login[.]example[.]com/a?b=1', 'login[.]example[.]com', '198[.]51[.]100[.]7', 'asha[@]example[.]org', 'example[.]org', 'evil[.]example[.]net', '2024-01-26', '#sun']);
		expect(itemsIn(items.map(safely).join('\n')).map((item) => item.text)).toEqual(items.map((item) => item.text));
	});
	it('stays quick with a large text', () => {
		for (const part of ['a.', 'a@', '#a', '1.2.3.', ':a:', 'http://', 'a-', 'f', '( ', 'www.a.com/?'])
			expect(itemsIn(part.repeat(100_000 / part.length)).length, part).toBeLessThan(10);
		expect(KINDS).toHaveLength(9);
	}, 20_000);
});
