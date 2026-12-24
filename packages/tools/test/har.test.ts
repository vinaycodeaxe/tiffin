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
	extra?: Record<string, unknown>;
}

const entry = (p: Parts) => ({
	startedDateTime: '2026-01-15T09:30:00.000Z',
	time: 12.5,
	request: { method: 'GET', url: p.url ?? 'https://example.com/', httpVersion: 'HTTP/2', cookies: p.cookies ?? [], headers: p.headers ?? [], queryString: p.query ?? [], ...(p.post === undefined ? {} : { postData: p.post }), headersSize: -1, bodySize: -1 },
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
		expect(removed(report).headers).toEqual({ Authorization: 1, 'Proxy-Authorization': 1, 'X-Api-Key': 1, 'x-amz-security-token': 1, 'X-CSRF-Token': 1, 'Ocp-Apim-Subscription-Key': 1 });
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
			{ post: { mimeType: '', text: '' } }
		]);
		for (const secret of ['Tr0ub4dor', 'plain words', 'asha', '4821', 'salary.pdf', 'JVBERi0', 'raw text body']) expect(text).not.toContain(secret);
		expect(removed(report).requests).toEqual({ 'application/json': 1, 'application/x-www-form-urlencoded': 1, 'multipart/form-data': 1, '—': 1 });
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
		const awkward = ['<input ', '&#92;', '%5C', '"a":"', 'a=', '://', '\\', '"a"   ', 'a'.repeat(500), 'token="', '/auth', 'a.', ' ', '-----BEGIN PRIVATE KEY-----', 'Bearer ', 'a@'];
		clean([
			{ post: { mimeType: 'application/json', text: JSON.stringify({ password: '\\\\"\'\\ \\abc12345' }) } },
			...awkward.map((part) => ({ content: { mimeType: 'text/html', text: `abc12345 ${part.repeat(Math.ceil(200_000 / part.length))}` } })),
			{ url: `https://example.com/?${'a%253D'.repeat(20_000)}` },
			{ content: { mimeType: 'image/png', encoding: 'base64', text: 'QUJD+0a/'.repeat(500_000) } }
		], keep);
		const { user, system } = process.cpuUsage(start);
		expect((user + system) / 1000).toBeLessThan(6000);
	}, 60_000);

	it('names the result after the source', () => {
		expect(cleanedName('shop.example.com.har')).toBe('shop.example.com-cleaned.har');
		expect(cleanedName('.har')).toBe('recording-cleaned.har');
	});
});
