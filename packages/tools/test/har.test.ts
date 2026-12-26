import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { cleanedName, cleanHar, countText, REMOVED, sampleHar, type HarOptions } from '../src/security/har';

type Pair = { name: string; value: string };
const pair = (name: string, value: string): Pair => ({ name, value });
const all: HarOptions = { responses: true, names: [], phrases: [] };
const keep: HarOptions = { ...all, responses: false };

interface Parts {
	url?: string;
	headers?: Pair[];
	query?: Pair[];
	cookies?: unknown[];
	post?: unknown;
	responseHeaders?: Pair[];
	responseCookies?: unknown[];
	content?: unknown;
	redirect?: string;
	request?: Record<string, unknown>;
	extra?: Record<string, unknown>;
}

const entry = (p: Parts) => ({
	startedDateTime: '2026-01-15T09:30:00.000Z',
	time: 12.5,
	request: { method: 'GET', url: p.url ?? 'https://example.com/', httpVersion: 'HTTP/2', cookies: p.cookies ?? [], headers: p.headers ?? [], queryString: p.query ?? [], ...(p.post === undefined ? {} : { postData: p.post }), ...p.request, headersSize: -1, bodySize: -1 },
	response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/2', cookies: p.responseCookies ?? [], headers: p.responseHeaders ?? [], content: p.content ?? { size: 0, mimeType: 'text/plain' }, redirectURL: p.redirect ?? '', headersSize: -1, bodySize: -1 },
	cache: {},
	timings: { send: 0, wait: 12, receive: 0.5 },
	...p.extra
});
const har = (entries: Parts[], log: Record<string, unknown> = {}) =>
	JSON.stringify({ log: { version: '1.2', creator: { name: 'WebInspector', version: '537.36' }, pages: [], entries: entries.map(entry), ...log } });
const clean = (entries: Parts[], options = all, log = {}) => cleanHar(har(entries, log), options);
const removed = (report: ReturnType<typeof cleanHar>['report']) => Object.fromEntries(report.removed.map((r) => [r.group, Object.fromEntries(r.items.map((i) => [i.name, i.count]))]));

const SECRET = 'q7Zp3LxV9sKd2Wn8Bt5R';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

describe('HAR cleaner', () => {
	it('empties cookies in both lists and headers, and reports names without values', () => {
		const { text, report } = clean([{
			headers: [pair('Cookie', `sid=${SECRET}; theme=dark`), pair('accept', '*/*')],
			cookies: [{ name: 'sid', value: SECRET }],
			responseHeaders: [pair('Set-Cookie', `refresh=${SECRET}x; Path=/; Secure\nlang=en; Path=/`)],
			responseCookies: [{ name: 'refresh', value: `${SECRET}x`, path: '/' }]
		}]);
		expect(text).not.toContain(SECRET);
		expect(text).not.toContain('theme=dark');
		const log = JSON.parse(text).log.entries[0];
		expect(log.request.cookies).toEqual([]);
		expect(log.response.cookies).toEqual([]);
		expect(log.request.headers).toEqual([pair('Cookie', REMOVED), pair('accept', '*/*')]);
		expect(removed(report)).toEqual({ cookies: { sid: 1, theme: 1, refresh: 1, lang: 1 } });
		expect(removed(clean([{ cookies: [{ name: 'only_listed', value: '1' }] }]).report)).toEqual({ cookies: { only_listed: 1 } });
		// Without an = sign it's all value, and browsers list that as either.
		for (const listed of [pair('ab12cd34ef', ''), pair('', 'ab12cd34ef')]) expect(removed(clean([{ headers: [pair('Cookie', 'ab12cd34ef; a=')], cookies: [listed, pair('a', '')] }]).report)).toEqual({ cookies: { '—': 1, a: 1 } });
		expect(JSON.stringify(report)).not.toContain(SECRET);
	});

	it('removes sign-in headers but keeps the scheme', () => {
		const { text, report } = clean([{
			headers: [
				pair('Authorization', `Bearer ${SECRET}`), pair('Proxy-Authorization', 'Basic dXNlcjpwYXNz'), pair('X-Api-Key', 'abc123'),
				pair('x-amz-security-token', SECRET), pair('X-CSRF-Token', 'csrf-1'), pair('x-goog-authuser', '0'), pair('Ocp-Apim-Subscription-Key', 'k-1'),
				pair('sec-websocket-protocol', `v1.k8s.io, base64url.bearer.authorization.k8s.io.${SECRET}`), pair('x-request-id', '3f2b1c9a-77d0-4a1e-9b52-0c5d8e1f2a3b'), pair('traceparent', '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01')
			]
		}]);
		const headers = JSON.parse(text).log.entries[0].request.headers as Pair[];
		expect(headers.slice(0, 7).map((h) => h.value)).toEqual(['Bearer REMOVED', 'Basic REMOVED', REMOVED, REMOVED, REMOVED, '0', REMOVED]);
		expect(headers[7]!.value).not.toContain(SECRET);
		// A support team needs these to find the request in its logs.
		expect(headers[8]!.value).toBe('3f2b1c9a-77d0-4a1e-9b52-0c5d8e1f2a3b');
		expect(headers[9]!.value).toContain('4bf92f3577b34da6a3ce929d0e0e4736');
		expect(removed(report).headers).toEqual({ Authorization: 1, 'Proxy-Authorization': 1, 'X-Api-Key': 1, 'x-amz-security-token': 1, 'X-CSRF-Token': 1, 'Ocp-Apim-Subscription-Key': 1, 'sec-websocket-protocol': 1 });
		expect(report.kept.headers.map((h) => h.name)).toContain('x-goog-authuser');
	});

	it('removes tokens in addresses, however deeply one address is encoded in another', () => {
		const inner = `https://app.example/cb?access_token=${SECRET}&lang=en`;
		const twice = encodeURIComponent(`https://mid.example/?next=${encodeURIComponent(inner)}`);
		const { text } = clean([
			{ url: `https://user:hunter2pass@example.com/a?page=2&token=${SECRET}#id_token=${JWT}`, query: [pair('page', '2'), pair('token', SECRET)] },
			{ url: `https://login.example/?continue=${twice}&page=3`, query: [pair('continue', decodeURIComponent(twice)), pair('page', '3')] },
			{ url: 'https://bucket.s3.amazonaws.com/f?X-Amz-Credential=AKIDEXAMPLE%2F2026&X-Amz-Signature=fe5f80&X-Amz-Date=20260115T000000Z' },
			{ url: `https://example.com/reset-password/${SECRET}/form` },
			{ url: `https://example.com/shop;jsessionid=1A2B3C?sort=name` },
			{ url: `https://example.com/g?variables=${encodeURIComponent('{"city":"Pune","apiKey":"k-9,x;y"}')}&op=list` },
			{ url: 'https://hooks.slack.com/services/T01ABCDEF/B01ABCDEF/' + 'abCD1234efGH5678ijKL9012' },
			{ url: 'https://api.telegram.org/bot123456789:AAE-abcdefghijklmnopqrstuvwxyz12345/getMe' }
		]);
		for (const secret of [SECRET, JWT, 'hunter2pass', 'fe5f80', 'AKIDEXAMPLE', '1A2B3C', 'k-9', 'abCD1234', 'AAE-abc']) expect(text).not.toContain(secret);
		const urls = (JSON.parse(text).log.entries as { request: { url: string; queryString: Pair[] } }[]).map((e) => e.request);
		expect(urls[0]!.url).toBe(`https://${REMOVED}@example.com/a?page=2&token=${REMOVED}#id_token=${REMOVED}`);
		expect(urls[0]!.queryString).toEqual([pair('page', '2'), pair('token', REMOVED)]);
		expect(decodeURIComponent(decodeURIComponent(urls[1]!.url))).toContain(`access_token=${REMOVED}&lang=en&page=3`);
		expect(urls[2]!.url).toContain('X-Amz-Date=20260115T000000Z');
		expect(urls[3]!.url).toBe(`https://example.com/reset-password/${REMOVED}/form`);
		expect(urls[4]!.url).toBe(`https://example.com/shop;jsessionid=${REMOVED}?sort=name`);
		expect(decodeURIComponent(urls[5]!.url)).toBe(`https://example.com/g?variables={"city":"Pune","apiKey":"${REMOVED}"}&op=list`);
	});

	const HEX = '3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c';
	const ID = '550e8400-e29b-41d4-a716-446655440000';
	/** As Chrome lists the fields of an address: still encoded. */
	const chrome = (url: string) => (url.split('#')[0]!.split('?')[1] ?? '').split('&').filter(Boolean).map((f) => pair(f.split('=')[0]!, f.split('=').slice(1).join('=')));
	/** The address of the first request, once it's clean everywhere it was repeated. */
	const address = (url: string, options = all) => {
		const { text } = clean([{ url, query: chrome(url), headers: [pair('Referer', url)], redirect: url }], options);
		const { request, response } = JSON.parse(text).log.entries[0];
		expect([request.headers[0].value, response.redirectURL], url).toEqual([request.url, request.url]);
		return { url: request.url as string, text };
	};

	it('removes codes from paths and addresses, and nothing around them', () => {
		// ‹…› marks what has to go. The rest of the address has to stay as it is.
		for (const marked of [
			`https://a.example/password/‹${HEX}›`, `https://a.example/login/email/‹${HEX}›`, `https://a.example/sign-in/‹${HEX}›`, `https://a.example/passwordless/‹${HEX}›`, `https://a.example/sso/‹${HEX}›`, `https://a.example/join/‹${HEX}›`,
			'https://acme.okta.com/welcome/‹XE6wE17zmphl3KqAPFxO›', 'https://a.example/users/log-in/‹SFMyNTY3ZjlhOGI3YzZkNWU0ZjNhMmIx›', `https://a.example/t/‹${HEX}›/reset`, `https://a.example/verify?‹${HEX}›`, `https://a.example/verify#‹${HEX}›`,
			`https://calendar.google.com/calendar/ical/asha%40gmail.com/private-‹${HEX}›/basic.ics`, `https://a.example/12345678/orders/‹${HEX}›`, `https://a.example/files/statement-‹${HEX}›.pdf`, `https://a.example/x/‹${SECRET}xYz›/view`, `https://a.example/i/‹${ID}›/confirm`,
			'https://a.example/verify/sms/‹482913›', 'https://a.example/otp/‹482-913›', 'https://a.example/verify?‹482913›', 'https://a.example/verify?code=‹482913›&lang=en', 'https://a.example/invite/‹aB3xK9›', 'https://a.example/activate/‹X7K9-Q2M4›',
			`https://a.example/#/reset/‹${HEX}›?tab=2`, 'https://a.example/#!/confirm?otp=‹482913›', `https://hooks.zapier.com/hooks/catch/123456/‹b1x9k2q›/`, `https://webhook.site/‹${ID}›`, 'https://api.telegram.org/‹bot123456789%3AAAE-abcdefghijklmnopqrstuvwxyz12345›/getMe',
			'https://‹asha:p@ssw0rd99›@a.example/x', 'https://a.example/?pw=‹hunter2›&user%5Bpass%5D=‹hunter2›', 'https://a.example/cart;PHPSESSID=‹k3l4›?x=1', `https://photos.example/share/‹${HEX}›/photo.jpg`
		]) expect(address(marked.replace(/[‹›]/g, '')).url).toBe(marked.replace(/‹[^›]*›/g, REMOVED));
	});

	it('tells a code from words after a step such as “reset-password”', () => {
		/** What happens to a step: it goes, it's listed with a Remove button, or it stays as an ordinary word. */
		const fate = (before: string, step: string) => {
			const { text, report } = clean([{ url: `https://a.example/${before}/${step}` }]);
			return !text.includes(`/${step}`) ? 'removed' : report.kept.paths.length ? 'listed' : 'kept';
		};
		for (const [fated, steps] of Object.entries({
			removed: 'reset-password/GiiYfMOgrvzrklizQRUQSDSlaDirIEKB reset-password/739104826517 verify/7391048265173910 magic/kqzvxwpjtrmbhgfdnslcqkzx invite/BEAIgaUrmyHiylZvJhGeDvIccauandvx login/ZQXJKVBWPFGHTRMNDLSC reset/GiiYfMOgrvzr',
			listed: 'reset-password/forgottenpasswordconfirmation reset-password/huvcitxexiqfwer auth/kiwifinkhjlxssal reset/xpiwa9pcnrnq login/office365',
			kept: `v1/password/strength auth/districts login/shortcuts hooks/workflows sessions/transcripts auth/changePassword login/signInWithGoogle verify/parseHTMLResponse reset/instructions auth/fingerprints password/requirements
				login/registrierung auth/einstellungen login/rejestracja auth/kirjautuminen login/lupakatasandi auth/panjikaran reset-password/2026-01-15 auth/v2beta1`
		})) for (const at of steps.split(/\s+/)) expect(fate(at.slice(0, at.lastIndexOf('/')), at.slice(at.lastIndexOf('/') + 1)), at).toBe(fated);
		let seed = 7; // Made-up codes, but the same ones every time.
		const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
		const codes = Array.from({ length: 500 }, () => Array.from({ length: 32 }, () => letters[(seed = (seed * 48271) % 2147483647) % 52]).join(''));
		expect(codes.filter((code) => fate('reset-password', code) !== 'removed')).toEqual([]);
	});

	it('looks inside addresses that are values of others, however they are encoded', () => {
		const e = encodeURIComponent;
		for (const [before, inner, after] of [
			['https://a.example/?next=', 'https://b.example/home?access_token=ab12cd', ''], ['https://a.example/?continue=', e(`https://b.example/reset-password/${HEX}`), '&page=3'], ['https://a.example/go?u=', e('https://b.example/verify?otp=482913&x=1'), '&page=3'],
			['https://a.example/?u=', e(`https://b.example/?u=${e(`https://c.example/?r=${e('/verify?otp=482913')}`)}`), ''], ['https://a.example/?u=', e('https://asha:hunter2@b.example/'), ''], ['https://a.example/L0/', 'https:%2F%2Fb.example%2Freset%3Fotp=482913', '/1/x'],
			['https://a.example/#data=', e(`user=1&hash=${HEX}`), ''], ['https://a.example/?q=', e('{"json":{"password":"hunter2","page":1}}'), '']
		] as const) {
			const secret = /ab12cd|3f9a[\da-f]{28}|482913|asha(?::|%3A|%253A)hunter2|hunter2/;
			// Only the secret changes: how the rest is encoded doesn't.
			expect(address(before + inner + after).url).toBe(before + inner.replace(secret, REMOVED) + after);
		}
		const { text } = clean([{ responseHeaders: [pair('Refresh', '0; url=https://b.example/cb?access_token=ab12cd')], extra: { _initiator: { url: 'https://a.example/?next=https://b.example/cb?token=ab12cd' } } }], all, { pages: [{ title: 'Shop - https://b.example/verify/482913' }] });
		expect(text).not.toMatch(/ab12cd|482913/);
		expect(text).toContain(`0; url=https://b.example/cb?access_token=${REMOVED}`);
	});

	it('leaves ordinary addresses and headers alone, and never takes a site’s name for a secret', () => {
		const urls = `https://shop.example.com/products/iphone-15-pro-max-256gb?variant=44012345678901
			https://www.flipkart.com/samsung-galaxy-s24-ultra-256-gb/p/itmf5c2d3e4b6a78?marketplace=FLIPKART
			https://www.amazon.in/dp/B0CQYGF1QY/ref=sr_1_3?keywords=lunch+box&qid=1703500000&sr=8-3
			https://www.bbc.com/news/articles/c4g2x9q7z1eo
			https://www.nytimes.com/2024/12/25/world/asia/india-monsoon-crops-2024.html
			https://hi.wikipedia.org/wiki/%E0%A4%AE%E0%A5%81%E0%A4%82%E0%A4%AC%E0%A4%88
			https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Noto+Sans&display=swap
			https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxKKTU1Kg.woff2
			https://cdn.jsdelivr.net/npm/react@18.2.0/umd/react.production.min.js
			https://shop.example.com/_next/static/chunks/app/reset-password/%5Btoken%5D/page-3f9a8b7c6d5e4f3a.js
			https://shop.example.com/_next/static/V1StGXR8_Z5jdHi6B-myT/_buildManifest.js
			https://shop.example.com/media/catalog/product/cache/${HEX}/i/m/image_1.jpg
			https://shop.example.com/style.css?${HEX}
			https://www.google.com/maps/vt/pb=!1m4!1m3!1i12!2i2925!3i1816!2m3!1e0!2sm!3i420120488!3m17!2sen!3sIN!5e18
			https://api.example.com/auth/v2beta1/realms/acme-prod/protocol/openid-connect/certs
			https://api.example.com/v1/orders/${ID}/items/507f1f77bcf86cd799439011?page=2
			https://shop.example.com/login?next=%2Fcart%3Fstep%3D2
			https://shop.example.com/pin-code/411001?pincode=411001&code=IN&token_type=bearer
			https://shop.example.com/graphql?operationName=GetCart&variables=%7B%22id%22%3A12%7D
			https://video.example.com/dash/video-avc1-1080p-6/seg-12-v1-a1.m4s
			https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123DEF4&cid=123456789.1703500000&dl=https%3A%2F%2Fshop.example.com%2F&dt=Lunch%20boxes`.split(/\s+/);
		const headers = [pair('x-app-version', '4.12.0-build.1234'), pair('x-served-by', 'cache-bom4738-BOM, cache-fra-eddf8230045-FRA'), pair('content-type', 'multipart/form-data; boundary=----WebKitFormBoundary7MA4YWxkTrZu0gW'), pair('sec-websocket-protocol', 'graphql-ws, soap'), pair('access-control-allow-credentials', 'true')];
		const { text, report } = clean([...urls.flatMap((url) => [{ url, query: chrome(url), headers }, { url, query: [...new URL(url).searchParams].map(([n, v]) => pair(n, v)) }]), {
			// Each of these once wiped the site's own address out of the whole file.
			content: { mimeType: 'application/json', text: '{"token_endpoint":"https://api.example.com/v1/","session":"https://shop.example.com/","csrf":"shop.example.com"}' }
		}, { content: { mimeType: 'text/javascript', text: `gtag('config','G-1',{'cookie_domain':'example.com'})` } }]);
		expect(report.removed.map((r) => r.group)).toEqual(['responses']);
		const { entries } = JSON.parse(text).log;
		expect(entries.slice(0, -2).map((e: { request: { url: string } }) => e.request.url)).toEqual(urls.flatMap((url) => [url, url]));
		expect(entries[0].request.headers).toEqual(headers);
		expect(report.sites).toBe(new Set([...urls, 'https://example.com/'].map((url) => new URL(url).host)).size);
		// An ID or a short code can be harmless, so these are listed with a Remove button instead.
		expect(report.kept.paths.map((p) => p.name)).toEqual(expect.arrayContaining(['/orders/…', '/items/…', '/p/…', '/articles/…']));
	});

	it('finds tokens in lists, such as the protocols of a WebSocket', () => {
		for (const [value, cleaned] of [
			[`token, ${HEX}`, `token, ${REMOVED}`], ['bearer, hunter2', `bearer, ${REMOVED}`], [`v1, ${SECRET}`, `v1, ${REMOVED}`], ['realtime, openai-insecure-api-key.ek_68af296e8e408191a1120ab6383263c2, openai-beta.realtime-v1', `realtime, openai-insecure-api-key.ek_${REMOVED}, openai-beta.realtime-v1`],
			['base64url.bearer.authorization.k8s.io.ZXlKaGJHY2lPaUpTVXpJMU5pSjkuZXlKemRXSWlPaUpoYzJoaEluMC5jMmxuYm1GMGRYSmw, v4.channel.k8s.io', `base64url.bearer.authorization.k8s.io.${REMOVED}, v4.channel.k8s.io`]
		] as const) for (const name of ['Sec-WebSocket-Protocol', 'X-Thing']) expect(JSON.parse(clean([{ headers: [pair(name, value)] }]).text).log.entries[0].request.headers[0].value, value).toBe(cleaned);
		for (const value of ['asha:hunter2pw', 'Basic dXNlcjpwYXNz']) expect(clean([{ headers: [pair('X-Authorization', value)] }]).text).not.toMatch(/hunter2pw|dXNlcjpwYXNz/);
	});

	it('removes everything it lists for review when asked', () => {
		const url = `https://a.example/orders/${ID}?filter%5Bphone%5D=9876543210&First+Name=Asha&a%3Ab=x1`;
		const entries: Parts[] = [{ url, query: chrome(url), headers: [pair('Referer', `https://a.example/?Last+Name=Rao&u=${encodeURIComponent('https://b.example/?city=Pune')}`), pair('X-Shop', 'north')] }];
		const { kept } = clean(entries).report;
		expect(kept.fields.map((f) => f.name).sort()).toEqual(['First Name', 'Last Name', 'a:b', 'city', 'filter[phone]', 'u']);
		expect([...kept.paths, ...kept.headers].map((k) => k.name)).toEqual(['/orders/…', 'x-shop']);
		for (const { name } of [...kept.fields, ...kept.paths, ...kept.headers]) {
			const again = clean(entries, { ...all, names: [name] }).report.kept;
			expect([...again.fields, ...again.paths, ...again.headers].map((k) => k.name), name).not.toContain(name);
		}
		const { text } = clean(entries, { ...all, names: [...kept.fields, ...kept.paths, ...kept.headers].map((k) => k.name) });
		expect(text).not.toMatch(/9876543210|Asha|Rao|x1|Pune|550e8400|north/);
	});

	it('counts and lists every name, however many there are, the rarest first', () => {
		const url = `https://a.example/?${Array.from({ length: 260 }, (_, i) => `field${i}=x`).join('&')}`;
		const { kept } = clean([{ url }, { url: `${url}&zork=ab12cd34ef56` }]).report;
		expect(kept.fields).toHaveLength(261);
		expect(kept.fields[0]).toEqual({ name: 'zork', count: 1 });
		const { report } = clean([{ headers: [pair('Cookie', Array.from({ length: 300 }, (_, i) => `c${i}=v${i}`).join('; '))] }]);
		expect(Object.keys(removed(report).cookies!)).toHaveLength(300);
	});

	it('finds a name whether a letter and its dot are one character or two', () => {
		const [e, unicode] = [encodeURIComponent, (s: string) => [...s].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')];
		const coded = (s: string) => [...s].map((c) => `&#${c.codePointAt(0)};`).join('');
		// Keyboards type the first of each pair. Unicode's usual form is the second.
		const pairs = ['\u09df\u09af\u09bc', '\u09dc\u09a1\u09bc', '\u0a36\u0a38\u0a3c', '\u0b5c\u0b21\u0b3c', '\u095c\u0921\u093c', '\u095b\u091c\u093c', '\u095e\u092b\u093c'];
		const one = (s: string) => pairs.reduce((text, p) => text.replaceAll(p.slice(1), p[0]!), s);
		const two = (s: string) => pairs.reduce((text, p) => text.replaceAll(p[0]!, p.slice(1)), s);
		for (const name of ['রায়', 'বড়ুয়া', 'চট্টোপাধ্যায়', 'ਸ਼ਰਮਾ', 'ଓଡ଼ିଶା', 'राठौड़', 'ज़ोया', 'फ़ातिमा']) {
			expect(one(name), name).not.toBe(two(name));
			const entries: Parts[] = [one(name), two(name)].flatMap((form) => [form, e(form), unicode(form), coded(form)].map((text) => ({ extra: { _title: `${text} - Profile` } })));
			for (const typed of [one(name), two(name)]) {
				expect(countText(clean(entries).text, typed), name).toBe(8);
				expect(countText(clean(entries, { ...all, phrases: [typed] }).text, typed), name).toBe(0);
			}
		}
		const { text } = clean([{ url: 'https://a.example/u?name=%E0%A6%B0%E0%A6%BE%E0%A7%9F' }], all, { pages: [{ id: 'p', title: '\u09b0\u09be\u09df - Profile' }] });
		expect(countText(text, '\u09b0\u09be\u09df')).toBe(2);
	}, 30_000);

	it('searches for text in every way a browser or a site writes it, and removes all of them', () => {
		const b64 = (s: string) => Buffer.from(s).toString('base64');
		const coded = (s: string) => [...s].map((c) => `&#${c.codePointAt(0)};`).join('');
		const e = encodeURIComponent;
		for (const [typed, forms] of Object.entries({
			"D'Souza": ['D%27Souza', 'D&#039;Souza', 'D’Souza', 'D\\u2019Souza', 'd%2527souza', "D\\'Souza"],
			'asha@example.com': [e(e('asha@example.com')), 'asha&#64;example.com', coded('asha@example.com'), 'asha\\u0040example.com', 'asha\\x40example.com', b64('{"email":"asha@example.com"}'), '<a data-cfemail="5a3b29323b1a3f223b372a363f74393537">'],
			'Asha Rao': ['Asha%2520Rao', 'asha+rao', 'Asha&nbsp;Rao', 'asha-rao', 'Asha\\u00a0Rao', 'Asha%2BRao', 'As\u200bha Rao', 'A&shy;sha Rao', 'Asha\\u00ad Rao', 'Asha%E2%80%8B%20Rao', 'Asha <wbr>Rao'], 'José': ['Jos%C3%89', 'Jos&eacute;', 'Jose\u0301', 'jos\\u00e9'],
			'आशा': ['\\u0906\\u0936\\u093e', e('आशा'), coded('आशा'), b64('नाम: आशा')], '+91 98765 43210': ['9876543210', '%2B91-98765-43210', '98765&nbsp;43210'], 'müller.de': ['xn--mller-kva.de'], 'Nguyễn': ['Nguy\u00ea\u0303n', 'Nguye\u0302\u0303n'], 'عائشہ خان': ['عائشہ\u200f خان', 'عائشہ&rlm; خان'], 'C:\\Users\\asha': ['C%3A%5CUsers%5Casha', 'C:\\\\Users\\\\asha']
		})) for (const form of forms) {
			const entries: Parts[] = [{ content: { mimeType: 'text/html', text: `x ${form} y` } }, { extra: { _note: `x ${form} y` } }];
			expect(countText(clean(entries, keep).text, typed), `${typed} in ${form}`).toBe(2);
			const gone = clean(entries, { ...keep, phrases: [typed] });
			expect(countText(gone.text, typed), `${typed} after removing ${form}`).toBe(0);
			expect(removed(gone.report).elsewhere?.['Text you entered'], form).toBe(2);
		}
		// The placeholder isn't something people have to look for.
		const { text } = clean([{ url: 'https://example.com/?token=abc123' }], { ...all, phrases: ['Remo'] });
		expect([countText(text, 'Remo'), countText(text, 'Ved'), countText(text, '\u200b\u200b\u200b')]).toEqual([0, 0, 0]);
		expect(JSON.parse(text).log.entries[0].request.url).toBe(`https://example.com/?token=${REMOVED}`);
		const listed = clean([{ url: `https://example.com/?u=${e(`https://b.example/?to=${e('asha+rao@example.com')}`)}`, content: { mimeType: 'text/html', text: 'asha&#64;example.com icon@2x.png' } }], keep);
		expect(listed.report.kept.emails.map((m) => m.name).sort()).toEqual(['asha+rao@example.com', 'asha@example.com']);
	}, 30_000);

	it('follows a removed value into referrers, HTTP/2 paths, stacks, titles, comments and other sites', () => {
		const { text, report } = clean([
			{ headers: [pair('Authorization', `Bearer ${SECRET}`)] },
			{
				url: `https://other.example/u/${SECRET}/avatar`,
				headers: [pair('Referer', `https://example.com/?x=${SECRET}`), pair(':path', `/u/${SECRET}/avatar`), pair('x-debug', `id-${SECRET}`)],
				responseHeaders: [pair('Location', `https://example.com/next?ticket=${SECRET}`), pair('Link', `<https://x.example/${SECRET}>; rel=next`)],
				redirect: `https://example.com/next?ticket=${SECRET}`,
				extra: {
					comment: `saw ${SECRET}`,
					_initiator: { type: 'script', stack: { callFrames: [{ functionName: '', url: `https://example.com/app.js?token=${SECRET}`, lineNumber: 1 }] } },
					cache: { beforeRequest: { eTag: SECRET } }
				}
			}
		], all, { pages: [{ startedDateTime: '', id: 'page_1', title: `https://example.com/?session=${SECRET}`, pageTimings: {} }], comment: `made with ${SECRET}` });
		expect(text).not.toContain(SECRET);
		expect(removed(report).elsewhere?.['Copies of removed values']).toBeGreaterThan(0);
		// A standalone copy inside a longer word goes with the word.
		expect(text).toContain(`https://other.example/u/${REMOVED}/avatar`);
	});

	it('removes request bodies of every kind', () => {
		const { text, report } = clean([
			{ post: { mimeType: 'application/json; charset=utf-8', text: '{"password":"Tr0ub4dor&3","note":"plain words"}' } },
			{ post: { mimeType: 'application/x-www-form-urlencoded', text: 'user=asha&pin=4821', params: [pair('user', 'asha'), pair('pin', '4821')] } },
			{ post: { mimeType: 'multipart/form-data', params: [{ name: 'file', fileName: 'salary.pdf', contentType: 'application/pdf', value: 'JVBERi0' }] } },
			{ post: 'raw text body' },
			{ headers: [pair('x-echo', 'Tr0ub4dor&3')] },
			{ post: { mimeType: '', text: '' } },
			{ request: { _content: { text: 'AAECAwQFBgcICQ==', size: 10, encoding: 'base64' } } }
		]);
		for (const secret of ['Tr0ub4dor', 'plain words', 'asha', '4821', 'salary.pdf', 'JVBERi0', 'raw text body', 'AAECAw']) expect(text).not.toContain(secret);
		expect(removed(report).requests).toEqual({ 'application/json': 1, 'application/x-www-form-urlencoded': 1, 'multipart/form-data': 1, '—': 2 });
	});

	it('removes received data by default, and searches it when kept', () => {
		const json = JSON.stringify({ access_token: SECRET, token_type: 'Bearer', profile: { apiKey: 'k-short', city: 'Pune' }, usage: { totalTokens: '91' } });
		const page = `<meta name="csrf-token" content="abc-csrf"><input type="hidden" name="__RequestVerificationToken" value='v1-xyz'><input name=city value=Pune>`;
		const entries: Parts[] = [
			{ content: { size: 9, mimeType: 'application/json', text: json } },
			{ content: { size: 9, mimeType: 'application/json', encoding: 'base64', text: btoa(json) } },
			{ content: { size: 9, mimeType: 'text/html', text: page } },
			{ content: { size: 9, mimeType: 'image/png', encoding: 'base64', text: 'iVBORw0KGgo=' } },
			{ content: { size: 9, mimeType: 'text/javascript', text: `var config = {'clientSecret': 'cs-1', theme: "dark"}; // ${SECRET}` } }
		];
		const gone = clean(entries);
		expect(gone.text).not.toMatch(/Pune|iVBOR|theme|base64/);
		expect(removed(gone.report).responses).toEqual({ 'application/json': 2, 'image/png': 1, 'text/html': 1, 'text/javascript': 1 });

		const kept = clean(entries, keep);
		for (const secret of [SECRET, btoa(json), 'k-short', 'abc-csrf', 'v1-xyz', 'cs-1']) expect(kept.text).not.toContain(secret);
		const contents = (JSON.parse(kept.text).log.entries as { response: { content: { text: string; encoding?: string } } }[]).map((e) => e.response.content);
		expect(JSON.parse(contents[0]!.text)).toEqual({ access_token: REMOVED, token_type: 'Bearer', profile: { apiKey: REMOVED, city: 'Pune' }, usage: { totalTokens: '91' } });
		expect(contents[1]).not.toHaveProperty('encoding');
		expect(contents[2]!.text).toContain('<input name=city value=Pune>');
		expect(contents[2]!.text).toContain(`content="${REMOVED}"`);
		expect(contents[3]!.text).toBe('iVBORw0KGgo=');
		expect(contents[4]!.text).toBe(`var config = {'clientSecret': '${REMOVED}', theme: "dark"}; // ${REMOVED}`);
	});

	it('finds secrets in JSON inside JSON, numbers, attributes and copied headers', () => {
		const nested = JSON.stringify({ body: JSON.stringify({ detail: JSON.stringify({ refresh_token: 'r-1 "quoted" end', city: 'Pune' }), otp: 482913, count: 7 }) });
		const page = `<div data-csrf-token="c-1" class="token-list">x</div><script nonce="n-1">window.API_KEY = 'k-1'; let page = "home";</script>`;
		const dump = `GET / HTTP/1.1\r\nHost: example.com\r\nCookie: sid=s-1; a=b\r\nX-Auth-Token: x-1\r\nAccept: text/html`;
		const { text } = clean([
			{ content: { mimeType: 'application/json', text: nested } }, { content: { mimeType: 'text/html', text: page } }, { extra: { _headersText: dump, _meta: { sessionToken: 'm-1' } } },
			{ headers: [pair('x-config', '{"clientSecret":"h-1","region":"in"}')] }
		], keep);
		for (const secret of ['r-1', 'quoted', '482913', 'c-1', 'n-1', 'k-1', 's-1', 'x-1', 'm-1', 'h-1']) expect(text, secret).not.toContain(secret);
		const log = JSON.parse(text).log.entries;
		const body = JSON.parse(JSON.parse(log[0].response.content.text).body);
		expect(body).toMatchObject({ otp: REMOVED, count: 7 });
		expect(JSON.parse(body.detail)).toEqual({ refresh_token: REMOVED, city: 'Pune' });
		expect(log[1].response.content.text).toBe(`<div data-csrf-token="${REMOVED}" class="token-list">x</div><script nonce="${REMOVED}">window.API_KEY = '${REMOVED}'; let page = "home";</script>`);
		expect(log[2]._headersText).toBe(`GET / HTTP/1.1\r\nHost: example.com\r\nCookie: ${REMOVED}\r\nX-Auth-Token: ${REMOVED}\r\nAccept: text/html`);
		expect(log[3].request.headers[0].value).toBe(`{"clientSecret":"${REMOVED}","region":"in"}`);
	});

	it('finds named secrets however a page, a script or an answer writes them', () => {
		const amp = (s: string) => s.replace(/"/g, '&quot;');
		const page = (text: string, mimeType = 'text/html') => ({ content: { mimeType, text } });
		for (const text of [
			'<input type="hidden" id="field-3" name="csrf_token" value="ab12cd34ef">', `<div data-page="${amp('{"props":{"auth":{"api_token":"ab12cd34ef"},"n":1}}')}"></div>`, '{"token":{"value":"ab12cd34ef","ttl":9}}', '{"refresh_token":["ab12cd34ef"]}', '{"otp":{"value":12345678}}',
			'localStorage.setItem("access_token", "ab12cd34ef")', 'xhr.setRequestHeader("X-Api-Key","ab12cd34ef")', 'const token = `ab12cd34ef`;', `h['X-CSRF-Token'] = 'ab12cd34ef'`, 'JSON.parse("{\\u0022access_token\\u0022:\\u0022ab12cd34ef\\u0022}")', '<textarea name="api_key">ab12cd34ef</textarea>', '<Password><![CDATA[ab12cd34ef]]></Password>',
			'<meta http-equiv="refresh" content="0; url=https://example.com/cb?access_token=ab12cd34ef">', `<input type="hidden" name="SAMLResponse" value="ab12cd34ef${'PHNhbWxw'.repeat(1200)}">`, JSON.stringify({ html: '<input name="_token" value="ab12cd34ef">' }), '<a href="/cb?a=1&amp;otp=12345678">', '{"url":"https:\\/\\/a.example\\/verify\\/12345678"}',
			`{"data":"${btoa('{"access_token":"ab12cd34ef"}')}"}`, '<div data-state="%7B%22access_token%22%3A%22ab12cd34ef%22%7D">',
			'{"tokens":{"access":"ab12cd34ef"}}', '{"tokens":["ab12cd34ef"]}', '[{"name":"STRIPE_SECRET_KEY","value":"ab12cd34ef"}]', '{"value":"ab12cd34ef","type":"env","key":"DB_PASSWORD"}', '{"recovery_codes":["ab12cd34ef"],"backupCodes":["x","ab12cd34ef"]}', '{"email_code":"ab12cd34ef","phoneCode":"ab12cd34ef"}',
			'{"kty":"EC","crv":"P-256","x":"f83OJ3D2xF1B","d":"ab12cd34ef"}', '<session id="ab12cd34ef"/>', '<token value="ab12cd34ef"/>', '<dict><key>authToken</key><string>ab12cd34ef</string></dict>', '<label>API key</label><input id="k" value="ab12cd34ef">', '<entry key="db.password">ab12cd34ef</entry>',
			// Labels, messages, and names whose end says what they are.
			'<dl><dt>API key</dt>\n<dd><code>ab12cd34ef</code></dd></dl>', '<tr><td>Status</td><td>Token</td><td>ab12cd34ef</td></tr>', '<p><b>Access token:</b> ab12cd34ef</p>', '{"html":"<td>Secret key<\\/td><td>ab12cd34ef<\\/td>"}', '{"note":"API key: ab12cd34ef"}', '<dt>Password</dt><dd>ab12cd34ef</dd>',
			'<p>Your code is 12345678.</p>', '<b>12345678</b> is your Example sign-in code', 'OTP: 12345678', 'Your one-time password for Rs 500 at Example is 12345678', '<p>Your code is <b>12345678</b></p>', '<p>Your Example code is:</p>\n<table><tr><td style="font-size:32px">12345678</td></tr></table>', '<p>Password:&nbsp;<b>ab12cd34ef</b></p>', 'Your account is ready. Password: ab12cd34ef',
			'Your new password is ab12cd34ef.', 'The Wi-Fi password is ab12cd34ef', 'Your 6-digit code is 12345678', '<h1>Your verification code</h1><p>12345678</p>', 'Generated password: ab12cd34ef', '<dt>Session</dt><dd>ab12cd34ef</dd><dt>API keys</dt><dd>ab12cd34ef</dd>', `<dt>Access token</dt><dd>${'ab12cd34ef'.repeat(40)}</dd>`, '<div data-nonce="ab12cd34ef">', '<script>config.sid="ab12cd34ef"</script>', '{"contrase\\u00f1a":"ab12cd34ef","contraseña":"ab12cd34ef"}',
			'db:\n  password: ab12cd34ef\n  - token: ab12cd34ef\nsecret = ab12cd34ef\n', '{"type":"success","data":"[{\\"token\\":1},\\"ab12cd34ef\\"]"}', '{"type":"data","nodes":[]}\n{"type":"chunk","data":[{"auth":1},{"token":2},"ab12cd34ef"]}'
		]) expect(clean([page(text)], keep).text, text.slice(0, 90)).not.toMatch(/ab12cd34ef|12345678|eyJhY2Nlc3/);
		// Nuxt and SvelteKit send the places of values instead of the values. The places have to stay.
		for (const [before, after] of [['', ''], ['<script type="application/json" id="__NUXT_DATA__">', '</script>']] as const) {
			const data = (token: string) => `${before}[{"data":1},{"token":2,"code":3,"city":4},"${token}",["Ref",2],"Pune"]${after}`;
			expect(JSON.parse(clean([page(data('ab12cd34ef'))], keep).text).log.entries[0].response.content.text).toBe(data(REMOVED));
		}
		// Browsers keep pages in other alphabets as base64.
		const latin = clean([{ content: { mimeType: 'text/html; charset=iso-8859-1', encoding: 'base64', text: btoa('caf\u00e9 <input name="csrf" value="ab12cd34ef">') } }, { content: { mimeType: 'application/pdf', encoding: 'base64', text: btoa('%PDF-1.7\n\x00\x01') } }], keep);
		expect(JSON.parse(latin.text).log.entries[0].response.content).toEqual({ mimeType: 'text/html; charset=iso-8859-1', text: `café <input name="csrf" value="${REMOVED}">` });
		expect(latin.report.files).toBe(1);
		for (const same of ['{"token_type":"Bearer","password_hint":"pet","total_tokens":12,"code":"IN","cookie_domain":"example.com"}', '{"tokens":512,"usage":{"tokens":"1,024"}}', '{"country":"India","phoneCode":"+91"}', '[{"name":"city","value":"Pune"},{"key":"page","value":"2"}]', '<dt>Password</dt><dd>Changed 3 days ago</dd><dt>PIN</dt><dd>411001</dd><th>Token</th><th>Created</th><b>Session:</b> Keynote', 'Your code of conduct is 1200 words. Your order 12345678 is ready. Your zip code is 41101. Your tracking code is 12345678. The password is SHA-256 hashed.',
			'<dt>Last password change</dt><dd>26-Dec-2026</dd><tr><td>Reset password</td><td>26-Dec-2026</td></tr>', '<li><a>Change password</a></li><li><a href="/2-factor">2-factor authentication</a></li><li><a>Web3Forms</a></li>', '<label>Password</label><input type="password" title="Password: 8 to 20 characters" name="p"> <small>Forgot it?</small>', 'Reset password: https://shop.example.com/help/2', '<td>Password manager</td><td>1Password</td><p>Session ID: SVS401, Ticket: INC0012345</p>', '<script>k.pass="failed";e.sid="default"</script>', '<a id="forgot-password" href="/password/forgot">Forgot password?</a><a id="session-list" href="/sessions">Sessions</a><input name="page" value="ab12cd34ef">', 'throw Error("Unexpected token: " + type);let isSecret=!0', '.a{background:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")}'])
			expect(JSON.parse(clean([page(same)], keep).text).log.entries[0].response.content.text).toBe(same);
		// What's beside a label can be an ordinary word, so it stays in other places too, also when the page itself goes.
		const url = 'https://example.com/help/Summer2026';
		expect(JSON.parse(clean([{ url, ...page('<p>Password: Summer2026</p>') }]).text).log.entries[0].request.url).toBe(url);
	});

	it('leaves the code in scripts alone, so they still run', () => {
		const code = 'this.unk_token=void 0;const a={token:e.token},b=e.session=f(1);t(Error("invalid file signature:"+s.C+","+s.D)),o="session: ".concat(x),i.type=n?"password":"text";fetch(u,{credentials:"same-origin"});if(k.password==c)token=next()\nlet key = {\n  token: read(),\n}';
		for (const [mimeType, text] of [['application/javascript', code], ['text/html; charset=utf-8', `<p>Hi</p><script>${code}</script><p>Bye</p>`]] as const) {
			const read = (body: string) => JSON.parse(clean([{ content: { mimeType, text: body } }], keep).text).log.entries[0].response.content.text;
			expect(read(text)).toBe(text);
			for (const secret of ['g("token=ab12cd34ef")', 'g("/cb?token=ab12cd34ef")', 'g("cb?token=ab12cd34ef")', "g('a=1&otp=ab12cd34ef')", 'var token="ab12cd34ef"', 'g({password:"ab12cd34ef"})']) expect(read(text.replace('void 0', secret)), secret).toBe(text.replace('void 0', secret.replace('ab12cd34ef', REMOVED)));
		}
	});

	it('doesn’t take the name of a token in a script for the token', () => {
		const text = 'const TOKEN_KEY="access_token",REFRESH_TOKEN="refresh_token",CSRF_TOKEN="csrf-token";';
		const address = 'https://a.example/oauth/token?grant_type=refresh_token&access_token=ab12cd34ef&client_id=web';
		const cleaned = clean([{ content: { mimeType: 'application/javascript', text } }, { url: address }]);
		expect(JSON.parse(cleaned.text).log.entries[1].request.url).toBe(address.replace('ab12cd34ef', REMOVED));
	});

	it('finds secrets in XML answers and in forms with several parts', () => {
		const form = `--x\r\nContent-Disposition: form-data; name="password"\r\n\r\nmango & lime 42\r\n--x--`;
		const xml = '<Result xmlns="https://sts.example/"><AccessKeyId>ASIAIOSFODNN7EXAMPLE</AccessKeyId><SecretAccessKey>wJalr/XUtnFEMI+K7MDENG</SecretAccessKey><Region>ap-south-1</Region></Result>';
		const { text, report } = clean([
			{ post: { mimeType: 'multipart/form-data; boundary=x', text: form } },
			{ headers: [pair('x-note', 'mango & lime 42')], content: { mimeType: 'text/xml', text: xml } },
			{ content: { mimeType: 'application/json', text: JSON.stringify({ xml }).replaceAll('/', '\\/') } }
		], keep);
		expect(text).not.toMatch(/mango|EXAMPLE|wJalr|XUtnFEMI/);
		const [, kept] = JSON.parse(text).log.entries;
		expect(kept.response.content.text).toBe(xml.replace('ASIAIOSFODNN7EXAMPLE', REMOVED).replace('wJalr/XUtnFEMI+K7MDENG', REMOVED));
		expect(kept.request.headers).toEqual([pair('x-note', REMOVED)]);
		expect(removed(report).elsewhere).toMatchObject({ SecretAccessKey: 2 });
	});

	it('finds copies inside longer words and property names, but leaves dates and ordinary words', () => {
		const { text } = clean([{
			headers: [
				pair('Cookie', `last_visit=2026-01-15T09:30:00Z; seen=widget-2000-pro; sid=${SECRET}; cart=9f8e7d6c5b4a; big=918273645546372819`),
				pair('Authorization', `Basic ${btoa('asha:open sesame!')}`)
			],
			extra: { _files: [`avatar_${SECRET}.png`, `${SECRET}${SECRET}`, 'cart 9f8e7d6c5b4a', 'open sesame!'], _byId: { [`user-${SECRET}`]: 1 }, _started: 918273645546372819 }
		}, { url: 'https://example.com/products/widget-2000-pro' }]);
		for (const secret of [SECRET, '9f8e7d6c5b4a', 'sesame']) expect(text).not.toContain(secret);
		const [first, second] = JSON.parse(text).log.entries;
		expect(first._files).toEqual([`avatar_${REMOVED}.png`, REMOVED + REMOVED, `cart ${REMOVED}`, REMOVED]);
		expect(first._byId).toEqual({ [`user-${REMOVED}`]: 1 });
		expect(first.startedDateTime).toBe('2026-01-15T09:30:00.000Z');
		expect(second.request.url).toBe('https://example.com/products/widget-2000-pro');
		// A password can be a birthday. The same digits in a longer number are something else, and so is a date in the usual form.
		const birthday = clean([{ post: { mimeType: 'application/json', text: '{"password":"15011990","pin":"2026-01-15"}' } }, { url: 'https://example.com/?q=15011990&r=a%2015011990&n=115011990&m=150119901', extra: { _born: 15011990 } }]);
		const { request, startedDateTime, _born } = JSON.parse(birthday.text).log.entries[1];
		expect([request.url, startedDateTime, _born]).toEqual([`https://example.com/?q=${REMOVED}&r=a%20${REMOVED}&n=115011990&m=150119901`, '2026-01-15T09:30:00.000Z', 15011990]);
	});

	it('reads pages before removing them, and doesn’t take ordinary parts of their addresses for secrets', () => {
		const copy = 'https://example.com/?q=ab12cd34ef56';
		for (const page of ['<input name="csrf" value="ab12cd34ef56">', 'user: asha\npassword: ab12cd34ef56', '<a href="https://a.example/verify/ab12cd34ef56">', '[{"token":1},"ab12cd34ef56"]', '{"name":"API_KEY","value":"ab12cd34ef56"}'])
			expect(JSON.parse(clean([{ url: copy }, { content: { mimeType: 'text/html', text: page } }]).text).log.entries[0].request.url, page).toBe(`https://example.com/?q=${REMOVED}`);
		const url = 'https://www.example.com/dp/B0CS5XW6TN/ref=sr_1_3?crid=2M096C61O4MLT&qid=1705312345';
		const script = 'k={key:"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/="}';
		for (const options of [all, keep]) {
			const { text, report } = clean([{ url }, { content: { mimeType: 'text/html', text: `<a href="${url}">Book</a>` } }, { content: { mimeType: 'text/javascript', text: script } }], options);
			expect([JSON.parse(text).log.entries[0].request.url, removed(report).elsewhere]).toEqual([url, undefined]);
		}
	});

	it('lists email addresses that are still there', () => {
		const { report } = clean([{ url: 'https://example.com/?to=asha%40example.com', headers: [pair('x-user', 'Asha@example.com')] }]);
		expect(report.kept.emails).toEqual([{ name: 'asha@example.com', count: 2 }]);
	});

	it('handles socket and event-stream messages', () => {
		const extra = {
			_webSocketMessages: [{ type: 'send', time: 1, opcode: 1, data: `{"auth_token":"${SECRET}"}` }, { type: 'receive', time: 2, opcode: 1, data: `{"hello":"Pune","echo":"${SECRET}"}` }],
			_eventSourceMessages: [{ time: 3, eventName: 'm', data: `{"session_id":"s-1","n":1}` }]
		};
		expect(clean([{ extra }]).text).not.toMatch(/q7Zp3|Pune|s-1/);
		const kept = clean([{ extra }], keep);
		expect(kept.text).not.toMatch(/q7Zp3|s-1/);
		expect(kept.text).toContain('Pune');
	});

	it('recognises published token formats under harmless names', () => {
		const tokens = [JWT, 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789', 'xoxb-1234567890-abcdefghij', 'AKIAIOSFODNN7EXAMPLE', `AIza${'a1'.repeat(17)}b`, 'sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc'];
		const { text } = clean(tokens.map((t) => ({ url: `https://example.com/?q=${t}`, query: [pair('q', t)], headers: [pair('x-info', `note ${t}`)], extra: { _custom: { deep: [`before ${t} after`] } } })));
		for (const token of tokens) expect(text).not.toContain(token);
		expect(text).toContain(`before ${REMOVED} after`);
	});

	it('keeps ordinary values, so the file stays useful', () => {
		const url = 'https://example.com/list?page=2&code=IN&state=Kerala&sort=name&date=2026-01-15T09:30:00Z&total_tokens=812&token_type=bearer';
		const { text, report } = clean([{
			url,
			headers: [pair('user-agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), pair('sec-ch-ua', '"Chromium";v="140"'), pair('etag', '"5f2b-61a"'), pair('content-security-policy', "script-src 'nonce-abc'"), pair('www-authenticate', 'Basic realm="Orders"')],
			query: [pair('page', '2'), pair('code', 'IN')]
		}], keep);
		const request = JSON.parse(text).log.entries[0].request;
		expect(request.url).toBe(url);
		expect(request.headers.map((h: Pair) => h.value)).toEqual(['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', '"Chromium";v="140"', '"5f2b-61a"', "script-src 'nonce-abc'", 'Basic realm="Orders"']);
		expect(report.removed).toEqual([]);
		expect(report.kept.headers).toEqual([]);
		expect(report.kept.fields.map((f) => f.name)).toContain('page');
		expect(JSON.parse(text).log.entries[0].timings).toEqual({ send: 0, wait: 12, receive: 0.5 });
	});

	it('removes extra names and exact text on request', () => {
		const entries: Parts[] = [{ url: 'https://example.com/?tenant=acme&q=Asha+Rao', headers: [pair('X-Tenant', 'acme-7'), pair('x-user', 'Asha Rao')], content: { mimeType: 'text/plain', text: 'Hello ASHA RAO' } }];
		const plain = clean(entries, keep);
		expect(plain.report.kept.headers.map((h) => h.name)).toEqual(['x-tenant', 'x-user']);
		expect(countText(plain.text, 'asha rao')).toBe(3);
		const { text, report } = clean(entries, { responses: false, names: ['X-Tenant', 'tenant'], phrases: [' asha rao '] });
		expect(text).not.toMatch(/acme|asha/i);
		expect(removed(report).elsewhere?.['Text you entered']).toBe(3);
		expect(countText(text, 'asha rao')).toBe(0);
		expect(() => clean(entries, { ...keep, phrases: ['ab'] })).toThrow(ToolError);
	});

	it('treats special characters in chosen text literally', () => {
		const { text } = clean([{ headers: [pair('x-note', 'cost (a+b)* and axb')] }], { ...keep, phrases: ['(a+b)*'] });
		expect(JSON.parse(text).log.entries[0].request.headers[0].value).toBe(`cost ${REMOVED} and axb`);
	});

	it('cleans again without changing or miscounting a cleaned file', () => {
		const first = cleanHar(sampleHar(), keep);
		const second = cleanHar(first.text, keep);
		expect(second.text).toBe(first.text);
		expect(second.report.removed.filter((r) => r.group !== 'requests')).toEqual([]);
	});

	it('cleans its own example', () => {
		const { text, report } = cleanHar(sampleHar(), all);
		expect(text).not.toMatch(/demo8f3a|eyJ|correct horse|asha@/);
		expect(report).toMatchObject({ entries: 3, sites: 2 });
		expect(report.removed.map((r) => r.group)).toEqual(['cookies', 'headers', 'addresses', 'requests', 'responses']);
	});

	it('keeps unusual data valid and treats __proto__ as data', () => {
		const source = har([{ headers: [pair('x-a', 'quote " slash \\ and 🍱'), pair('', ''), pair('Authorization', `Bearer ${SECRET}`)] }]).replace('"cache":{}', '"cache":{"__proto__":{"polluted":true}},"_x":null');
		const { text } = cleanHar(source, all);
		expect(JSON.parse(text).log.entries[0].request.headers[0].value).toBe('quote " slash \\ and 🍱');
		expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
	});

	it('refuses files that aren’t recordings', () => {
		for (const bad of ['', '{', '[]', '{"log":{}}', '{"log":{"entries":{}}}', 'null', har([]), '{"log":{"entries":[1,2]}}']) expect(() => cleanHar(bad, all), bad).toThrow(ToolError);
		const deep = `{"log":{"entries":[{"x":${'['.repeat(5000)}${']'.repeat(5000)}}]}}`;
		expect(() => cleanHar(deep, all)).toThrow(ToolError);
		expect(cleanHar(`\uFEFF${har([{}])}`, all).report.entries).toBe(1);
	});

	it('survives fields of the wrong type', () => {
		const odd = JSON.stringify({ log: { entries: [{ request: 'x', response: [1], headers: 3 }, { request: { url: 5, headers: { a: 1 }, cookies: 'c', queryString: [null, 1], postData: 7 }, response: { content: 'text', headers: [null, { name: 1, value: 2 }] } }] } });
		expect(cleanHar(odd, all).report.entries).toBe(2);
	});

	it('finds copies wherever a secret was first seen and however the copy is written', () => {
		let seed = 42; // Made-up secrets, but the same ones every time.
		const from = (abc: string, n: number) => Array.from({ length: n }, () => abc[(seed = (seed * 48271) % 2147483647) % abc.length]).join('');
		const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
		const digits = '23456789';
		const secrets: Record<string, () => string> = {
			hex: () => from('0123456789abcdef', 32),
			base64: () => `${from(`${letters}+/`, 41)}7k=`,
			signed: () => `s:${from(letters + digits, 32)}.${from(`${letters}+/`, 43)}`,
			number: () => from(digits, 16),
			password: () => from(letters, 6) + from('!@#$%&*"\\\'<', 1) + from(digits, 3) + from(' +/?=', 1) + from(letters, 4),
			symbols: () => from('!@#$%^&*()_+-=[]{}|:\'",.<>/?`~\\', 6) + from(letters + digits, 8),
			hindi: () => `पास${from(letters, 4)}${from('&" \\', 1)}🍱${from(digits, 4)}`
		};
		const url = encodeURIComponent;
		const json = (text: string) => ({ mimeType: 'application/json', text });
		const first: Record<string, (s: string) => Parts> = {
			bearer: (s) => ({ headers: [pair('Authorization', `Bearer ${s}`)] }),
			basic: (s) => ({ headers: [pair('Authorization', `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`asha:${s}`)))}`)] }),
			key: (s) => ({ headers: [pair('X-Api-Key', s)] }),
			cookie: (s) => ({ headers: [pair('Cookie', `lang=en; session_id=${url(s)}`)] }),
			'plain cookie': (s) => ({ headers: [pair('Cookie', `sid=${s}`)] }),
			address: (s) => ({ url: `https://a.example/x?access_token=${url(s)}&page=1` }),
			json: (s) => ({ post: json(JSON.stringify({ user: 'x', password: s })) }),
			form: (s) => ({ post: { mimeType: 'application/x-www-form-urlencoded', text: `user=x&password=${url(s)}` } }),
			params: (s) => ({ post: { mimeType: 'multipart/form-data', params: [pair('password', s)] } })
		};
		const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
		const copies: Record<string, (s: string) => Parts> = {
			header: (s) => ({ headers: [pair('x-note', `id ${s} end`)] }),
			query: (s) => ({ url: `https://b.example/?q=${url(s)}` }),
			'form query': (s) => ({ url: `https://b.example/?q=${url(s).replace(/%20/g, '+')}` }),
			'address in address': (s) => ({ url: `https://b.example/?next=${url(`https://c.example/?q=${url(s)}`)}` }),
			path: (s) => ({ url: `https://b.example/files/${url(s)}/view` }),
			body: (s) => ({ content: json(JSON.stringify({ list: ['a', s] })) }),
			'JSON in JSON': (s) => ({ content: json(JSON.stringify({ raw: JSON.stringify({ v: s }) })) }),
			'escaped JSON': (s) => ({ content: json(JSON.stringify({ v: s }).replace(/[<>&'\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)) }),
			page: (s) => ({ content: { mimeType: 'text/html', text: `<p>${html(s)}</p>` } }),
			'numbered page': (s) => ({ content: { mimeType: 'text/html', text: `<p>${s.replace(/[^\w-]/gu, (c) => `&#${c.codePointAt(0)};`)}</p>` } }),
			script: (s) => ({ extra: { _initiator: { stack: [{ url: `https://b.example/app.js?v=${url(s)}` }] } } })
		};
		const wrong: string[] = [];
		for (const [kind, make] of Object.entries(secrets))
			for (const [place, put] of Object.entries(first))
				for (const [as, copy] of Object.entries(copies)) {
					const secret = make();
					const { text } = clean([put(secret), copy(secret)], keep);
					if (JSON.stringify(JSON.parse(text).log.entries[1]) !== JSON.stringify(entry(copy(REMOVED)))) wrong.push(`${kind} in ${place}, copied to ${as}: ${secret}`);
				}
		expect(wrong).toEqual([]);
	}, 60_000);

	it('stays quick on large and awkward text', () => {
		const start = process.cpuUsage();
		const awkward = ['id:100000,code:A0;', 'key:', '<x><![CDATA[', '"token":{', '\\/\\/a', '/reset/a1', '<input ', '&#92;', '%5C', '"a":"', 'a=', '://', '\\', '"a"   ', 'a'.repeat(500), 'token="', '/auth', 'a.', ' ', '-----BEGIN PRIVATE KEY-----', 'Bearer ', 'a@'];
		clean([
			{ post: { mimeType: 'application/json', text: JSON.stringify({ password: '\\\\"\'\\ \\abc12345' }) } },
			...awkward.map((part) => ({ content: { mimeType: 'text/html', text: `abc12345 ${part.repeat(Math.ceil(200_000 / part.length))}` } })),
			{ url: `https://example.com/?${'a%253D'.repeat(20_000)}` },
			{ url: `https://example.com/${'a1/'.repeat(20_000)}?u=${'https://e.com/?u='.repeat(5000)}`, headers: [pair('x-list', 'token, a1B2c3, '.repeat(5000))] },
			{ content: { mimeType: 'image/png', encoding: 'base64', text: 'QUJD+0a/'.repeat(500_000) } }
		], keep);
		clean([{ content: { mimeType: 'text/html', text: 'name="a" '.repeat(150_000) } }]);
		const { user, system } = process.cpuUsage(start);
		expect((user + system) / 1000).toBeLessThan(10_000);
	}, 60_000);

	it('names the result after the source', () => {
		expect(cleanedName('shop.example.com.har')).toBe('shop.example.com-cleaned.har');
		expect(cleanedName('.har')).toBe('recording-cleaned.har');
	});
});
