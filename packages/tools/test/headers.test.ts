import { describe, expect, it } from 'vitest';
import { renderMessage, type UiMessage } from '@tiffin/core';
import { checkAnswer, nextSteps, readCookie, stepTitle } from '../src/security/headers/check';
import { buildPolicy, planHeaders, SERVERS, writeConfig, type Plan } from '../src/security/headers/config';
import { checkPolicies, policiesOf, readPolicy } from '../src/security/headers/csp';
import { commandFor, mainAnswer, readHeaders, values } from '../src/security/headers/read';
import { SAMPLE, SAMPLE_ADDRESS } from '../src/security/headers/sample';

const say = (message: UiMessage) => renderMessage(message);
const judge = async (text: string, start?: string) => {
	const { answers } = readHeaders(text, start);
	const report = await checkAnswer(answers[mainAnswer(answers)]!, answers);
	return { ...report, of: (id: string) => report.checks.find((c) => c.id === id), steps: nextSteps(report.checks).map((c) => say(stepTitle(c))) };
};
const notes = async (policy: string) => (await checkPolicies(policiesOf(readHeaders(policy).answers[0]!))).map((n) => `${n.weight} ${n.directive} ${n.value}`.trim());

/** From curl 8.14.1 and Apache 2.4.67 on this computer: curl -vI http://localhost:4731/old, with its progress. */
const VERBOSE = `* Host localhost:4731 was resolved.
* IPv6: ::1
* IPv4: 127.0.0.1
  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current
                                 Dload  Upload   Total   Spent    Left  Speed
  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0*   Trying [::1]:4731...
* connect to ::1 port 4731 from ::1 port 54809 failed: Connection refused
*   Trying 127.0.0.1:4731...
* Connected to localhost (127.0.0.1) port 4731
* using HTTP/1.x
> HEAD /old HTTP/1.1
> Host: localhost:4731
> User-Agent: curl/8.14.1
> Accept: */*
> Origin: https://other.example
>\u0020
* Request completely sent off
< HTTP/1.1 301 Moved Permanently
HTTP/1.1 301 Moved Permanently
< Date: Sat, 02 Jan 2027 03:51:16 GMT
Date: Sat, 02 Jan 2027 03:51:16 GMT
< Server: Apache/2.4.67 (Unix)
Server: Apache/2.4.67 (Unix)
< Set-Cookie: PHPSESSID=q8h2m4k1v9sd; path=/
Set-Cookie: PHPSESSID=q8h2m4k1v9sd; path=/
< Location: http://localhost:4731/
Location: http://localhost:4731/
<\u0020

  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0
* Connection #0 to host localhost left intact`;

/** From curl 8.14.1: curl -v https://tiffin.tools/privacy. The answer starts behind the progress. */
const SECURE = `* ALPN: curl offers h2,http/1.1
} [317 bytes data]
* SSL connection using TLSv1.3 / AEAD-CHACHA20-POLY1305-SHA256 / [blank] / UNDEF
*  SSL certificate verify ok.
* Connected to tiffin.tools (2606:4700:3035::ac43:817f) port 443
> GET /privacy HTTP/2\r
> Host: tiffin.tools\r
> \r
\r  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0< HTTP/2 200 \r
< content-type: text/html\r
< strict-transport-security: max-age=31536000\r
< server: cloudflare\r
< \r
{ [1360 bytes data]
100 70547  100 70547    0     0  61946      0  0:00:01  0:00:01 --:--:-- 61992`;

describe('reading what a server sent', () => {
	it('follows curl through redirects, and takes the page at the end', () => {
		const { answers } = readHeaders('HTTP/1.1 301 Moved Permanently\r\nLocation: https://www.example.com/a\r\n\r\nHTTP/1.1 100 Continue\r\n\r\nHTTP/2 200 \r\ncontent-type: text/html\r\nset-cookie: a=1\r\nset-cookie: b=2\r\n\r\n', 'http://example.com/');
		expect(answers.map((a) => [a.status, a.url])).toEqual([[301, 'http://example.com/'], [200, 'https://www.example.com/a']]);
		expect(mainAnswer(answers)).toBe(1);
		expect(values(answers[1]!, 'set-cookie')).toEqual(['a=1', 'b=2']);
	});

	it('reads curl -v once, with the address, the encryption and who asked', () => {
		const [first] = readHeaders(VERBOSE).answers;
		expect(first).toMatchObject({ status: 301, url: 'http://localhost:4731/old', origin: 'https://other.example', tls: null });
		expect(first!.headers.map(([name]) => name)).toEqual(['Date', 'Server', 'Set-Cookie', 'Location']);
		expect(readHeaders(SECURE).answers).toMatchObject([{ status: 200, url: 'https://tiffin.tools/privacy', tls: 'TLSv1.3' }]);
		expect(readHeaders(SECURE).answers[0]!.headers).toHaveLength(3);
	});

	it('takes what browsers copy, and never what they asked', () => {
		const lines = 'Request URL:\nhttps://shop.example/\nRequest Method:\nGET\nStatus Code:\n200 OK\nReferrer Policy:\nstrict-origin-when-cross-origin\nResponse Headers\ncontent-security-policy:\ndefault-src \'none\'; img-src https://a.example\nconnection:\nkeep-alive\nRequest Headers\ncookie:\nsession=mine\n';
		const [one] = readHeaders(lines).answers;
		expect(one).toMatchObject({ url: 'https://shop.example/', headers: [['content-security-policy', "default-src 'none'; img-src https://a.example"], ['connection', 'keep-alive']] });
		const [two] = readHeaders('content-type\ntext/html\nx-frame-options\nDENY\nx-own-thing\n1').answers;
		expect(two!.headers).toEqual([['content-type', 'text/html'], ['x-frame-options', 'DENY']]);
	});

	it('takes a policy alone, in a tag, wrapped or from a server’s settings', () => {
		for (const text of [
			"default-src 'self'; object-src 'none'", '"default-src \'self\'; object-src \'none\'"', "Content-Security-Policy: default-src 'self'; object-src 'none'",
			"content-security-policy: default-src 'self';\n  object-src 'none'", `add_header Content-Security-Policy "default-src 'self'; object-src 'none'" always;`, `Header always set Content-Security-Policy "default-src 'self'; object-src 'none'"`,
			'<head><meta content="default-src &#39;self&#39;; object-src &#39;none&#39;" http-equiv="Content-Security-Policy">'
		]) {
			const { answers, kind } = readHeaders(text);
			expect(kind, text).toBe('policy');
			expect(policiesOf(answers[0]!).map((p) => p.directives.map((d) => [d.name, ...d.values])), text).toEqual([[['default-src', "'self'"], ['object-src', "'none'"]]]);
		}
	});

	it('finds the page’s own policy after the headers, and no headers in the page', () => {
		const [answer] = readHeaders('HTTP/1.1 200 OK\ncontent-type: text/html\n\n<meta http-equiv=content-security-policy content="script-src \'self\'">\nserver: this is text\n').answers;
		expect(answer).toMatchObject({ headers: [['content-type', 'text/html']], meta: ["script-src 'self'"] });
	});

	it('only takes a policy that browsers see, in the head of the page', () => {
		const meta = '<meta http-equiv="Content-Security-Policy" content="img-src *">';
		const page = (html: string) => readHeaders(`HTTP/2 200\ncontent-type: text/html\n\n${html}`).answers[0]!.meta;
		expect(page(`<head><title>a</title>${meta}</head>`)).toEqual(['img-src *']);
		for (const html of [`<!-- ${meta} -->`, `<!-- ${meta}`, `<script>document.write('${meta}')</script>`, `<noscript>${meta}</noscript>`, `<head></head><body class="a">${meta}`]) expect(page(html), html).toEqual([]);
	});

	it('knows what an answer says about encryption when only the site’s name is known', async () => {
		for (const text of ['HTTP/2 200\ncontent-type: text/html', 'HTTP/3 200\ncontent-type: text/html', 'content-type: text/html\ncache-control: no-store']) {
			const { steps, of } = await judge(text, 'http://example.com/');
			expect([steps[0], of('redirect')], text).toEqual(['Add Strict-Transport-Security', undefined]);
		}
		expect((await judge('HTTP/1.1 200 OK\ncontent-type: text/html', 'http://example.com/')).steps[0]).toBe('Send visitors from http:// to https://');
	});

	it('says what is wrong with other text, quickly even if it is long', () => {
		for (const text of ['', 'hello there', '<html><p>Hi</p></html>', '{"log":{}}', '{"a":1', '[]']) expect(() => readHeaders(text), text).toThrow(/headers in this text|HAR recording/);
		const start = performance.now();
		for (const text of ['a'.repeat(900_000), '0 '.repeat(450_000), '<meta '.repeat(150_000), 'x:'.repeat(450_000), `HTTP/2 200\n${'  '.repeat(450_000)}`, 'content-security-policy: a\n'.repeat(20_000)])
			try {
				readHeaders(text);
			} catch {
				// Only the time matters here.
			}
		expect(performance.now() - start).toBeLessThan(4000);
	});

	it('reads a recording: pages, cookies on one line, and where things came from', () => {
		const entry = (url: string, dest: string, headers: [string, string][] = [], extra: object = {}) => ({
			request: { url, headers: [{ name: 'Sec-Fetch-Dest', value: dest }, { name: 'Referer', value: 'https://shop.example/' }] },
			response: { status: 200, headers: headers.map(([name, value]) => ({ name, value })), content: { mimeType: 'text/html', ...extra } }
		});
		const har = JSON.stringify({ log: { entries: [
			entry('https://shop.example/', 'document', [['Set-Cookie', 'a=1; Path=/\nb=2'], ['Server', 'x']], { text: btoa('<meta http-equiv="Content-Security-Policy" content="img-src *">'), encoding: 'base64' }),
			entry('https://shop.example/app.js', 'script'), entry('https://cdn.example/lib.js', 'script'), entry('wss://live.example/', 'websocket'),
			entry('https://pay.example/frame', 'iframe'), { ...entry('https://inside.example/x.js', 'script'), request: { url: 'https://inside.example/x.js', headers: [{ name: 'sec-fetch-dest', value: 'script' }, { name: 'referer', value: 'https://pay.example/' }] } },
			entry('https://x;script-src-elem/a.png', 'image'), entry("https://y'z/b.png", 'image'),
			{ request: {}, response: {} }, null
		] } });
		const { answers, loaded, kind } = readHeaders(har);
		expect(kind).toBe('recording');
		expect(values(answers[0]!, 'set-cookie')).toEqual(['a=1; Path=/', 'b=2']);
		expect(answers[0]!.meta).toEqual(['img-src *']);
		// What the payment frame loads follows that frame's policy, not the shop's.
		expect(loaded).toEqual([
			{ directive: 'script-src', source: "'self'" }, { directive: 'script-src', source: 'https://cdn.example' },
			{ directive: 'connect-src', source: 'wss://live.example' }, { directive: 'frame-src', source: 'https://pay.example' }
		]);
	});
});

describe('the command', () => {
	const unix = (text: string) => commandFor(text, false)?.command;

	it('asks over http first, to see where that leads', () => {
		expect(unix(' example.com/a?b=c&d ')).toBe("curl -sSL -D - -o /dev/null 'http://example.com/a?b=c&d'");
		expect(unix('https://example.com')).toBe("curl -sSL -D - -o /dev/null 'https://example.com/'");
		expect(commandFor('localhost:3000', true)).toEqual({ url: 'http://localhost:3000/', command: 'curl.exe -sSL -D - -o NUL "http://localhost:3000/"' });
		for (const text of ['localhost', '192.168.1.10', '[::1]', 'http://intranet', 'münchen.example']) expect(unix(text), text).toBeTruthy();
	});

	it('makes none from something else', () => {
		for (const text of ['', 'example', 'two words.example', 'ftp://example.com', 'javascript:alert(1)', 'anna:secret@example.com', 'http://:secret@example.com', 'http://']) expect(unix(text), text).toBeUndefined();
	});

	it('leaves nothing for a shell to run', () => {
		const text = `https://example.com/'";$(id)\`id\`!!\\%USERNAME%?a='"$HOME%5c`;
		for (const windows of [false, true]) {
			const { command, url } = commandFor(text, windows)!;
			const inside = command.slice(command.indexOf('http'), -1);
			expect(inside).not.toMatch(/['"`$\\!]|%(?![\da-f]{2})/i);
			expect(new URL(url).hostname).toBe('example.com');
		}
	});
});

describe('judging headers', () => {
	it('puts first what matters most for the sample', async () => {
		const { steps, of } = await judge(SAMPLE, `http://${SAMPLE_ADDRESS}/`);
		expect(steps).toEqual([
			'Add Strict-Transport-Security', 'Improve Cache-Control', 'Protect the cookie PHPSESSID', 'Add X-Frame-Options', 'Improve Referrer-Policy', 'Improve Content-Security-Policy',
			'Add Permissions-Policy', 'Add Cross-Origin-Opener-Policy', 'Hide the version in Server', 'Remove X-Powered-By', 'Remove X-XSS-Protection'
		]);
		expect(of('redirect')).toMatchObject({ state: 'good' });
		expect(of('nosniff')).toMatchObject({ state: 'good', weight: 0 });
		expect(of('software-x-powered-by')!.fix).toEqual({ where: 'php.ini', code: 'expose_php = Off' });
		// Somebody's session must not end up in a report.
		expect(JSON.stringify(of('cookie-PHPSESSID'))).not.toContain('3n8v5k2q7m4t9x1c');
		expect(of('cookie-PHPSESSID')!.better).toBe('Set-Cookie: PHPSESSID=…; Path=/; Secure; HttpOnly; SameSite=Lax');
		expect(of('cookie-currency')).toMatchObject({ state: 'good' });
	});

	it('follows all steps of a redirect to HTTPS', async () => {
		const hop = (from: string, to: string) => `> GET / HTTP/1.1\n> Host: ${from}\n>\n< HTTP/1.1 301 Moved\n< location: ${to}\n<\n`;
		const end = '> GET / HTTP/1.1\n> Host: www.a.example\n>\n< HTTP/1.1 200 OK\n< content-type: text/html\n<\n';
		const way = async (text: string) => (await judge(text)).of('redirect');
		expect(await way(hop('a.example', 'http://www.a.example/') + hop('www.a.example', 'https://www.a.example/') + end)).toMatchObject({ state: 'good', values: ['https://www.a.example/'] });
		expect(await way(hop('a.example', 'http://www.a.example/') + end)).toMatchObject({ state: 'missing', weight: 3 });
		// Two answers that have nothing to do with each other.
		expect(await way(`${end}${hop('a.example', 'https://a.example/')}`)).toMatchObject({ state: 'missing' });
	});

	it('takes the worst of several cookies with one name', async () => {
		const good = 'set-cookie: PHPSESSID=b; Path=/; Secure; HttpOnly; SameSite=Lax';
		for (const [first, second] of [['set-cookie: PHPSESSID=a; Path=/', good], [good, 'set-cookie: PHPSESSID=a; Path=/']]) expect((await judge(`HTTP/2 302\nlocation: /home\n${first}\n\nHTTP/2 200\n${second}`)).of('cookie-PHPSESSID')).toMatchObject({ state: 'weak', weight: 3 });
	});

	it('knows which headers only count with one value', async () => {
		const states = async (value: string) => {
			const { of } = await judge(`HTTP/2 200\n${['opener', 'embedder', 'resource'].map((n) => value.split('|').map((v) => `cross-origin-${n}-policy: ${v}`).join('\n')).join('\n')}`);
			return ['coop', 'coep', 'corp'].map((id) => of(id)!.state);
		};
		expect(await states('same-origin; report-to="a"')).toEqual(['good', 'weak', 'good']);
		for (const value of ['same-origin|same-origin', 'same-origin, same-origin', 'Same-Origin', 'nonsense']) expect(await states(value), value).toEqual(['weak', 'weak', 'weak']);
		expect(await states('require-corp')).toEqual(['weak', 'good', 'weak']);
		expect(await states('unsafe-none')).toEqual(['weak', 'info', 'weak']);
		expect(await states('cross-origin')).toEqual(['weak', 'weak', 'info']);
	});

	it('has nothing to add for a site that does it all', async () => {
		const { steps, checks } = await judge(`HTTP/2 200
content-type: text/html; charset=utf-8
strict-transport-security: max-age="63072000" ; includeSubDomains; preload
content-security-policy: default-src 'self'; script-src 'nonce-q83vEjRWeJCrze8SNFZ4kA==' 'strict-dynamic'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
x-content-type-options: NoSniff, nosniff
referrer-policy: no-referrer, strict-origin-when-cross-origin
permissions-policy: camera=(), geolocation=(self "https://maps.example")
cross-origin-opener-policy: same-origin; report-to="coop"
cache-control: no-store
server: nginx
set-cookie: __Host-sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax`);
		expect(steps).toEqual([]);
		expect(checks.filter((c) => c.state !== 'good').map((c) => c.id)).toEqual(['coep', 'corp']);
	});

	it('reads HSTS as browsers do', async () => {
		const state = async (value: string, url = 'https://a.example/') => {
			const check = (await judge(`HTTP/1.1 200 OK\nstrict-transport-security: ${value}`, url)).of('hsts');
			return check && [check.state, check.weight];
		};
		expect(await state('max-age=31536000')).toEqual(['good', 0]);
		expect(await state('max-age=3600; includeSubDomains')).toEqual(['weak', 2]);
		for (const value of ['max-age=0', 'includeSubDomains', 'max-age=1; max-age=31536000', 'max-age=soon', '31536000']) expect(await state(value), value).toEqual(['weak', 3]);
		// Without encryption browsers don't listen to it, so it says nothing there.
		expect(await state('max-age=31536000', 'http://a.example/')).toBeUndefined();
	});

	it('knows that frame-ancestors wins over X-Frame-Options, and what no longer works', async () => {
		const state = async (headers: string) => (await judge(`HTTP/2 200\n${headers}`)).of('framing')!;
		expect(await state("content-security-policy: frame-ancestors 'self'\nx-frame-options: ALLOWALL")).toMatchObject({ state: 'good', name: 'frame-ancestors' });
		expect(await state("content-security-policy: img-src *; frame-ancestors 'self' *; base-uri 'none'\nx-frame-options: DENY")).toMatchObject({ state: 'weak', weight: 2, better: "Content-Security-Policy: img-src *; frame-ancestors 'self'; base-uri 'none'" });
		// All policies count, so the strictest one decides.
		expect(await state("content-security-policy: frame-ancestors *\ncontent-security-policy: frame-ancestors 'none'")).toMatchObject({ state: 'good', values: ["frame-ancestors 'none'"] });
		expect(await state('content-security-policy-report-only: frame-ancestors \'none\'')).toMatchObject({ state: 'missing' });
		expect(await state('x-frame-options: ALLOW-FROM https://a.example')).toMatchObject({ state: 'weak', weight: 2 });
		expect(await state('x-frame-options: deny\nx-frame-options: DENY')).toMatchObject({ state: 'good' });
	});

	it('asks for page headers only on pages', async () => {
		const ids = async (type: string) => (await judge(`HTTP/2 200\ncontent-type: ${type}`)).checks.filter((c) => c.weight).map((c) => c.id);
		expect(await ids('application/json')).toEqual(['hsts', 'nosniff']);
		expect(await ids('text/html')).toEqual(['hsts', 'csp', 'framing', 'nosniff', 'referrer', 'permissions', 'coop']);
		expect((await judge('HTTP/1.1 301 Moved\nlocation: /b\nstrict-transport-security: max-age=31536000')).steps).toEqual([]);
	});

	it('tells harmless sharing from sharing with everybody who signed in', async () => {
		const state = async (headers: string, asked = '') => {
			const check = (await judge(`> GET /me HTTP/1.1\n> Host: api.example\n${asked}> \n< HTTP/1.1 200 OK\n< content-type: application/json\n${headers.split('\n').map((h) => `< ${h}`).join('\n')}`)).of('cors')!;
			return [check.state, check.weight];
		};
		const signedIn = 'access-control-allow-credentials: true';
		expect(await state('access-control-allow-origin: *')).toEqual(['info', 0]);
		expect(await state(`access-control-allow-origin: *\n${signedIn}`)).toEqual(['weak', 1]);
		expect(await state(`access-control-allow-origin: null\n${signedIn}`)).toEqual(['weak', 3]);
		expect(await state(`access-control-allow-origin: https://evil.example\n${signedIn}\nvary: Origin`, '> Origin: https://evil.example\n')).toEqual(['weak', 2]);
		expect(await state(`access-control-allow-origin: https://app.example\n${signedIn}\nvary: Accept, Origin`)).toEqual(['good', 0]);
		expect(await state('access-control-allow-origin: https://app.example')).toEqual(['weak', 1]);
		expect(await state('access-control-allow-origin: https://a.example, https://b.example')).toEqual(['weak', 1]);
	});

	it('warns when a shared cache may keep a cookie', async () => {
		const state = async (headers: string) => (await judge(`HTTP/2 200\n${headers}`)).of('cache')!.weight;
		expect(await state('set-cookie: sid=1\ncache-control: public, max-age=60')).toBe(3);
		expect(await state('set-cookie: theme=1\ncache-control: max-age=60')).toBe(2);
		expect(await state('set-cookie: sid=1')).toBe(2);
		for (const value of ['private, max-age=60', 'no-store', 'max-age=0, no-cache', 'no-cache']) expect(await state(`set-cookie: sid=1\ncache-control: ${value}`), value).toBe(0);
		expect(await state('cache-control: public, max-age=31536000, immutable')).toBe(0);
	});

	it('reads cookies as browsers do', async () => {
		const now = Date.parse('2027-01-02T00:00:00Z');
		expect(readCookie('SID=a=b; Expires=Sat, 09-Jan-27 00:00:00 GMT; Domain=.example.com; SAMESITE=strict; Secure', now)).toEqual({ name: 'SID', secure: true, httpOnly: false, sameSite: 'strict', domain: 'example.com', path: null, lifetime: 7 * 86_400, session: true });
		expect(readCookie('SID=a; Max-Age=60; Expires=Sat, 09 Jan 2027 00:00:00 GMT', now)!.lifetime).toBe(60);
		expect(readCookie('=; Path=/')).toBeNull();
		const weight = async (cookie: string) => (await judge(`HTTP/2 200\nset-cookie: ${cookie}`)).checks.find((c) => c.cookie)!.weight;
		expect(await weight('__Host-sid=1; Secure; Path=/app; HttpOnly; SameSite=Lax')).toBe(3);
		expect(await weight('__Host-sid=1; Secure; Path=/; HttpOnly; SameSite=Lax')).toBe(0);
		expect(await weight('theme=1; SameSite=None')).toBe(3);
		expect(await weight('theme=1; SameSite=None; Secure')).toBe(0);
		// Scripts have to read this one to send it back.
		expect(await weight('XSRF-TOKEN=1; Secure; Path=/; SameSite=Lax')).toBe(0);
		expect(await weight('auth_token=1; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000')).toBe(1);
		expect((await judge('HTTP/2 200\nset-cookie: sid=; Max-Age=0')).checks.some((c) => c.cookie)).toBe(false);
	});

	it('names software only when its version shows', async () => {
		const names = async (headers: string) => (await judge(`HTTP/2 200\ncontent-type: image/png\n${headers}`)).checks.filter((c) => c.state === 'shown' || c.state === 'old').map((c) => c.name);
		expect(await names('server: cloudflare\nx-frame-options: DENY')).toEqual([]);
		expect(await names('server: mw-web.eqiad.main-66bb8f76c9-h87tc')).toEqual([]);
		expect(await names('server: Microsoft-IIS/10.0\nx-aspnet-version: 4.0.30319\nx-powered-by: ASP.NET\nx-xss-protection: 0\nexpect-ct: max-age=0\np3p: CP="x"')).toEqual(['Server', 'X-AspNet-Version', 'X-Powered-By', 'Expect-CT', 'P3P']);
	});
});

describe('policies', () => {
	it('accepts Tiffin’s own, where WebAssembly is allowed and a second policy is stricter', async () => {
		const header = "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'none'";
		expect(await notes(header)).toEqual(["3 script-src 'unsafe-inline'", "0 script-src 'wasm-unsafe-eval'"]);
		const both = `HTTP/2 200\ncontent-security-policy: ${header}\n\n<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'wasm-unsafe-eval' 'sha256-q83vEjRWeJCrze8SNFZ4kKvN7xI0Vnh4q83vEjRWeJA='">`;
		expect((await notes(both)).filter((n) => !n.startsWith('0'))).toEqual([]);
	});

	it('finds the ways around a list of addresses', async () => {
		expect(await notes("script-src 'self' https://cdn.jsdelivr.net https://cdn.jsdelivr.net/npm/vue@3.5.0/dist/vue.js https://ajax.googleapis.com *.cloudfront.net https://own.example; object-src 'none'; base-uri 'none'; form-action 'none'")).toEqual([
			'3 script-src https://ajax.googleapis.com', '3 script-src https://cdn.jsdelivr.net', '3 script-src *.cloudfront.net'
		]);
		for (const source of ['*', 'https:', 'data:']) expect((await notes(`script-src ${source}`))[0]).toBe(`3 script-src ${source}`);
		// Browsers ignore the addresses here.
		expect((await notes("script-src 'nonce-q83vEjRWeJCrze8S' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'")).filter((n) => !n.startsWith('0'))).toEqual([]);
	});

	it('finds open lines for forms and for files with scripts', async () => {
		const rest = "object-src 'none'; base-uri 'none'";
		for (const source of ['*', 'https:']) expect(await notes(`script-src 'self'; ${rest}; form-action ${source}`)).toEqual([`1 form-action ${source}`]);
		expect(await notes(`script-src 'self'; script-src-elem 'self' https://cdn.jsdelivr.net; ${rest}; form-action 'self'`)).toEqual(['3 script-src-elem https://cdn.jsdelivr.net']);
		// The other way round, the looser line doesn't count for files.
		expect(await notes(`script-src 'self' https://cdn.jsdelivr.net; script-src-elem 'self'; ${rest}; form-action 'self'`)).toEqual([]);
		expect(await notes("default-src 'self'; frame-ancestors *, frame-ancestors 'none'; base-uri 'none'; form-action 'none'; default-src 'none'")).not.toContain('2 frame-ancestors *');
	});

	it('survives what browsers ignore', async () => {
		expect(await notes("default-src 'none'; constructor a; __proto__ b; toString; form-action 'none'; base-uri 'none'")).toEqual(['2 constructor', '2 __proto__', '2 tostring']);
		expect(await notes("scrip-src self; default-src http://[::1 https://a.b:port %zz 'nonsense' none; img-src http://a.example")).toEqual([
			'2 scrip-src', '2 img-src http://a.example', "2 default-src 'nonsense'", '2 default-src none', '1 default-src http://[::1', '1 default-src https://a.b:port', '1 default-src %zz', '1 base-uri', '1 form-action'
		]);
		expect(readPolicy("img-src a; IMG-SRC b;;  ; script-src")).toEqual([{ name: 'img-src', values: ['a'] }, { name: 'script-src', values: [] }]);
	});

	it('looks at frames in a policy that came alone', async () => {
		const only = async (text: string) => {
			const { answers } = readHeaders(text);
			return (await checkAnswer(answers[0]!, answers, true)).policyNotes.filter((n) => n.directive === 'frame-ancestors').map((n) => n.weight);
		};
		expect(await only("default-src 'self'")).toEqual([1]);
		expect(await only("default-src 'self'; frame-ancestors *")).toEqual([2]);
		expect(await only("default-src 'self'; frame-ancestors 'none'")).toEqual([]);
		// In a whole answer, X-Frame-Options may already do it, and the two have a check together.
		expect((await judge("HTTP/2 200\ncontent-security-policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors *")).steps).toEqual(['Add Strict-Transport-Security', 'Improve frame-ancestors', 'Add X-Content-Type-Options', 'Add Referrer-Policy', 'Add Permissions-Policy', 'Add Cross-Origin-Opener-Policy']);
	});

	it('notices a nonce that isn’t new each time', async () => {
		const answer = (nonce: string) => `HTTP/2 200\ncontent-security-policy: script-src 'nonce-${nonce}'; object-src 'none'; base-uri 'none'; form-action 'none'\n\n`;
		expect((await judge(answer('q83vEjRWeJCrze8S') + answer('q83vEjRWeJCrze8S'))).of('csp')).toMatchObject({ state: 'weak', weight: 2 });
		expect((await judge(answer('q83vEjRWeJCrze8S') + answer('AAAAEjRWeJCrze8S'))).of('csp')).toMatchObject({ state: 'good' });
	});
});

describe('settings for servers', () => {
	const wishes = { services: [], loaded: [], subdomains: false, features: false, reportOnly: true };

	it('builds a policy from what a page loads, without doubles', () => {
		expect(buildPolicy({ services: ['fonts'], loaded: [] })).toBe("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
		expect(buildPolicy({ services: ['youtube'], loaded: [{ directive: 'frame-src', source: 'https://www.youtube.com' }, { directive: 'media-src', source: "'self'" }, { directive: 'object-src', source: 'https://x.example' }] })).toContain("media-src 'self'; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'");
	});

	it('only finds its own advice good', async () => {
		for (const reportOnly of [true, false]) {
			const { headers } = planHeaders(null, { ...wishes, reportOnly });
			const { checks } = await judge(`HTTP/2 200\n${headers.map(([n, v]) => `${n}: ${v}`).join('\n')}`);
			expect(checks.filter((c) => c.weight).map((c) => c.id)).toEqual(reportOnly ? ['csp'] : []);
		}
	});

	it('keeps what is right, and takes care of headers that would come twice', async () => {
		const { answers } = readHeaders("HTTP/2 200\nstrict-transport-security: max-age=63072000\nx-frame-options: DENY\nreferrer-policy: unsafe-url\nx-powered-by: PHP/8\ncontent-security-policy: default-src *");
		const plan = planHeaders(await checkAnswer(answers[0]!, answers), wishes);
		expect(plan.headers.slice(0, 3).map(([n, v]) => `${n}: ${v.slice(0, 18)}`)).toEqual(['Strict-Transport-Security: max-age=63072000', "Content-Security-Policy-Report-Only: default-src 'self'", 'X-Frame-Options: DENY']);
		expect(plan).toMatchObject({ remove: ['X-Powered-By'], replace: ['Strict-Transport-Security', 'X-Frame-Options', 'Referrer-Policy'] });
		expect(writeConfig('nginx', plan)).toContain('proxy_hide_header Referrer-Policy;');
		expect(planHeaders(await checkAnswer(answers[0]!, answers), { ...wishes, reportOnly: false }).replace).toContain('Content-Security-Policy');
	});

	it('leaves a good policy alone, and never writes down a nonce', async () => {
		const names = async (policy: string) => {
			const { answers } = readHeaders(`HTTP/2 200\ncontent-security-policy: ${policy}`);
			const plan = planHeaders(await checkAnswer(answers[0]!, answers), wishes);
			return [plan.nonce, ...plan.headers.filter(([n]) => n.startsWith('Content-Security')).map(([n, v]) => `${n}: ${v}`)];
		};
		expect(await names("default-src 'self'; frame-ancestors *")).toEqual([false, "Content-Security-Policy: default-src 'self'; frame-ancestors 'self'"]);
		// Two of them have to become one header, as most servers keep only the last.
		expect(await names("default-src 'self'\ncontent-security-policy: frame-ancestors 'none'; base-uri 'none'")).toEqual([false, "Content-Security-Policy: default-src 'self', frame-ancestors 'none'; base-uri 'none'"]);
		expect(await names("script-src 'nonce-q83vEjRWeJCrze8S' 'strict-dynamic'; object-src 'none'; base-uri 'none'; form-action 'self'")).toEqual([true]);
		expect(await names("script-src 'nonce-abc' 'unsafe-eval'")).toEqual([true]);
	});

	/**
	 * How each was tested, on 2 January 2027: nginx 1.31.11, Apache 2.4.67, Caddy 2.11.9, Express 5 and Cloudflare's wrangler ran with
	 * these files in front of a program with bad headers. Each header arrived once. Netlify's parser and Vercel's schema accept theirs.
	 */
	it('writes values so that no quote or line break ends them early', () => {
		const plan: Plan = { headers: [['X-Test', `a "b" 'c' \\ <d> & $e\nX-Evil: 1`]], remove: ['Server', 'X-Bad"><evil'], replace: [], redirect: true, nonce: false };
		const text = Object.fromEntries(SERVERS.map(({ id }) => [id, writeConfig(id, plan, 'shop.example; evil')]));
		for (const [id, config] of Object.entries(text)) {
			expect(config, id).not.toMatch(/^\s*X-Evil/m);
			expect(config, id).not.toContain('evil"');
			expect(config, id).not.toContain('shop.example;');
		}
		expect(text.nginx).toContain(`add_header X-Test "a \\"b\\" 'c' \\\\ <d> & e X-Evil: 1" always;`);
		// Apache would take %{…} and %2 for variables.
		expect(writeConfig('apache', { ...plan, headers: [['Content-Security-Policy', 'report-uri https://log.example/csp?site=my%20shop']] })).toContain('"report-uri https://log.example/csp?site=my%%20shop"');
		expect(text.iis).toContain('value="a &#34;b&#34; \'c\' \\ &#60;d&#62; &#38; $e X-Evil: 1"');
		expect(JSON.parse(text.vercel!).headers[0].headers[0].value).toBe(`a "b" 'c' \\ <d> & $e X-Evil: 1`);
	});
});
