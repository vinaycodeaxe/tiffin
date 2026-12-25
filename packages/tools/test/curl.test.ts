import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { parseCurl, type CurlRequest } from '../src/lib/curl';
import { CURL_LANGUAGES, generateCode, hideSecrets, secretSummary } from '../src/lib/curl-code';
import { looksRandom, secretField, secretFormat, secretName } from '../src/security/secrets';

// What the generated code really sends was compared with curl itself, in all seven languages, while writing it.
// These keep the reading of commands, the escaping and the warnings from drifting.

const notes = (r: Pick<CurlRequest, 'notes'>) => r.notes.map((n) => renderMessage(n)).join('\n');
const text = (r: CurlRequest) => (r.body?.kind === 'data' ? r.body.parts.map((p) => ('text' in p ? p.text : `<${p.file}>`)).join('') : null);
const headers = (r: CurlRequest) => Object.fromEntries(r.headers);
const url = 'https://api.example.com/v1';

/** Run the generated JavaScript with a fake fetch and return what it would have sent. */
async function sent(command: string) {
	let call: unknown[] = [];
	const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
	await new AsyncFunction('fetch', 'console', generateCode(parseCurl(command), 'javascript').code)(
		async (...args: unknown[]) => ((call = args), { status: 200, text: async () => '' }),
		{ log() {} }
	);
	return { url: call[0] as string, init: (call[1] ?? {}) as { method?: string; body?: string; headers?: Record<string, string> } };
}

describe('reading a command like a shell', () => {
	it('handles every kind of quote, escape and continued line', () => {
		const r = parseCurl(`curl -X POST '${url}' \\
			-H "X-A: say \\"hi\\" \\$5" \\   
			-H 'X-B: back\\slash' -H X-C:\\ spaced\\ out \\
			--data-raw $'line\\nbreak it\\'s \\x41\\u20b9\\U0001F371 \\101'`);
		expect(headers(r)).toMatchObject({ 'X-A': 'say "hi" $5', 'X-B': 'back\\slash', 'X-C': 'spaced out' });
		expect(text(r)).toBe('line\nbreak it\'s A₹🍱 A');
	});

	it('joins text next to a quote, and keeps empty arguments', () => {
		expect(parseCurl(`curl https://example.com/"a b"'c'd`).url).toBe('https://example.com/a%20bcd');
		expect(text(parseCurl(`curl ${url} -d ''`))).toBe('');
	});

	it('reads \\x escapes as UTF-8, or as single characters the way Firefox writes them', () => {
		expect(text(parseCurl(`curl ${url} --data-raw $'\\xc3\\xa9'`))).toBe('é');
		expect(text(parseCurl(`curl ${url} --data-raw $'caf\\xe9!'`))).toBe('café!');
	});

	it('reads Copy as cURL (cmd), with carets, inner quotes and a real line break', () => {
		const r = parseCurl(`curl ^"https://example.com/a?x=1^&y=^%^41^" ^\r\n  -H ^"content-type: application/json^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":^\\^"c:^\\^\\dir^\\^",^\n\n^\\^"b^\\^":1^}^"`);
		expect(r.url).toBe('https://example.com/a?x=1&y=%41');
		expect(text(r)).toBe('{"a":"c:\\\\dir",\n"b":1}');
		expect(headers(r)['content-type']).toBe('application/json');
	});

	it('reads the older cmd style and PowerShell line endings', () => {
		const old = parseCurl(`curl "https://example.com/" ^\n -H "x-a: 1 ^ 2" ^\n --data-raw "{\\"a\\":\\"it's\\"}"`);
		expect(text(old)).toBe(`{"a":"it's"}`);
		expect(headers(old)['x-a']).toBe('1 ^ 2');
		expect(parseCurl('curl.exe -X PUT `\n  https://example.com/x').method).toBe('PUT');
	});

	it('skips what comes before curl and says what it left out after it', () => {
		expect(parseCurl(`$ curl ${url}`).url).toBe(url);
		expect(parseCurl(`cd /tmp && export A=1\ncurl ${url}`).url).toBe(url);
		expect(notes(parseCurl(`curl ${url} | jq .`))).toContain('after | was left out');
		expect(notes(parseCurl(`curl -s ${url} > out.json`))).toContain('instead of saving it');
		expect(notes(parseCurl(`curl ${url} 2>/dev/null`))).not.toMatch(/saving|first command/);
		expect(notes(parseCurl(`curl ${url}\ncurl ${url}/2`))).toContain('Only the first command');
		expect(parseCurl(`curl ${url} # get it`).url).toBe(url);
		// Commands often lose their backslashes when pasted.
		expect(parseCurl(`curl ${url}\n  -X DELETE`).method).toBe('DELETE');
	});

	it('keeps an unquoted & in the address, and warns about it', () => {
		const r = parseCurl('curl https://example.com/?a=1&b=2');
		expect(r.url).toBe('https://example.com/?a=1&b=2');
		expect(notes(r)).toContain('isn’t in quotes');
	});

	it('leaves shell variables as they are and lists them', () => {
		const r = parseCurl(`curl "${url}/$ID" -H "Authorization: Bearer \${TOKEN}" -d "at=$(date +%s)" -d '$NOT'`);
		expect(headers(r).Authorization).toBe('Bearer ${TOKEN}');
		expect(notes(r)).toContain('Fill in $ID, ${TOKEN}, $(date +%s).');
	});

	it('explains commands it cannot read', () => {
		for (const [command, problem] of [
			['', /Paste/], ['wget https://example.com', /Start with/], ['curl', /no address/], [`curl '${url}`, /never closed/], [`curl "${url}`, /never closed/],
			[`curl $'${url}`, /never closed/], [`curl ${url} -H`, /needs a value/], [`curl ${url} --frobnicate`, /isn’t a curl option/], [`curl ${url} -!`, /isn’t a curl option/],
			['curl ftp://example.com/a', /Only http/], ['curl https://exa%20mple', /can’t be read/], [`curl ${url} -d a -F b=c`, /together/], [`curl ${url} -F nothing`, /name=value/],
			[`curl ${url} -X 'BAD METHOD'`, /not a request method/], [`curl ${url} -m soon`, /seconds/], [`curl -T - ${url}`, /Name a file/], [`curl -G -d @file ${url}`, /Paste the data/],
			[`curl ${url} \u0000`, /can’t pass on/], [`curl ${url} ${'x'.repeat(200_001)}`, /200,000/]
		] as const) expect(() => parseCurl(command), command.slice(0, 60)).toThrow(problem);
	});

	it('stays quick on long and awkward input, which is read again as people type', () => {
		const start = process.cpuUsage();
		const long = (part: string) => part.repeat(100_000 / part.length);
		for (const s of [
			long('"'), `curl ${long("'a'")}`, `curl "${long('$(')}"`, `curl https://e.com ${long('\\\n')}`, `curl ^"${long('\\')}^"`, `curl${long('\n')}https://e.com`,
			`curl https://e.com -H 'X: a${long(' ')}b'`, `curl 'https://e.com/${long('[{')}'`,
			// Uploads and text without spaces, JSON that never ends, and starts of tokens and forms.
			...['iVBORw0K', 'नमस्ते', '"', '{"a":"\\"', '["{\\"a\\":1}",', 'eyJ-', '--\r\nname="a"\r\n', '<a>b', '-----BEGIN PRIVATE KEY-----'].map((part) => `curl https://e.com --data-raw '${long(part)}'`)
		]) {
			try {
				const { hidden } = hideSecrets(parseCurl(s));
				for (const { id } of CURL_LANGUAGES) generateCode(hidden, id);
			} catch (e) {
				expect(e).toBeInstanceOf(ToolError);
			}
		}
		const { user, system } = process.cpuUsage(start);
		expect((user + system) / 1000).toBeLessThan(4000);
	}, 30_000);
});

describe('options', () => {
	it('chooses the method and content type the way curl does', () => {
		expect(parseCurl(`curl ${url}`).method).toBe('GET');
		expect(parseCurl(`curl -I ${url}`).method).toBe('HEAD');
		expect(parseCurl(`curl -d a=1 ${url}`)).toMatchObject({ method: 'POST', headers: [['Content-Type', 'application/x-www-form-urlencoded']] });
		expect(headers(parseCurl(`curl --json '{}' ${url}`))).toEqual({ 'Content-Type': 'application/json', Accept: 'application/json' });
		expect(headers(parseCurl(`curl -d a=1 -H 'content-type: text/plain' ${url}`))).toEqual({ 'content-type': 'text/plain' });
		expect(parseCurl(`curl -T a/b.txt https://example.com/up/`)).toMatchObject({ method: 'PUT', url: 'https://example.com/up/b.txt', headers: [] });
		expect(parseCurl('curl example.com').url).toBe('http://example.com');
	});

	it('joins data, encodes it on request and moves it into the address with -G', () => {
		expect(text(parseCurl(`curl ${url} -d a=1 -d b=2 --data-urlencode 'c=x & y' --data-urlencode '=é'`))).toBe('a=1&b=2&c=x+%26+y&%C3%A9');
		expect(parseCurl(`curl -G '${url}?a=1#top' -d b=2 --data-urlencode 'q=c d'`)).toMatchObject({ method: 'GET', url: `${url}?a=1&b=2&q=c+d#top`, body: null });
		expect(parseCurl(`curl ${url} --url-query q=1 --url-query +raw%20`).url).toBe(`${url}?q=1&raw%20`);
	});

	it('takes a value from the rest of a short option, and never mistakes one for the address', () => {
		const r = parseCurl(`curl -sSLXPOST -m5 -uuser:pass --cacert ca.pem ${url} -o out.txt`);
		expect(r).toMatchObject({ method: 'POST', url, follow: true, timeout: 5, auth: { user: 'user', password: 'pass' } });
		expect(notes(r)).toContain('Not converted: --cacert.');
		expect(notes(r)).toContain('instead of saving it');
	});

	it('names every option it leaves out, but not ones that only change what curl prints', () => {
		expect(notes(parseCurl(`curl -sSvif --http2 --no-buffer ${url}`))).toBe('');
		expect(notes(parseCurl(`curl --retry 3 --netrc -E cert.pem --resolve a:1:b ${url}`))).toContain('Not converted: --retry, --netrc, -E, --resolve.');
		expect(notes(parseCurl(`curl ${url} --next -X PUT ${url}/2`))).toContain('after --next');
		expect(parseCurl(`curl ${url} --next -X PUT ${url}/2`)).toMatchObject({ method: 'GET', url });
	});

	it('moves a sign-in out of the address, where fetch refuses it', () => {
		expect(parseCurl('curl https://me:p%40ss@example.com/x')).toMatchObject({ url: 'https://example.com/x', auth: { user: 'me', password: 'p@ss' } });
		expect(notes(parseCurl(`curl -u me ${url}`))).toContain('ask for the password');
	});

	it('merges cookies and repeated headers, and drops ones that break libraries', () => {
		const r = parseCurl(`curl ${url} -b 'a=1; b=2' -b c=3 -H 'X-A: 1' -H 'x-a: 2' -H 'Connection: keep-alive' -H 'Content-Length: 9' -H 'Accept-Encoding: br' --compressed -H 'X-Empty;' -H 'Expect:' -H 'nonsense'`);
		expect(headers(r)).toEqual({ Cookie: 'a=1; b=2; c=3', 'X-A': '1, 2', 'X-Empty': '' });
		expect(notes(r)).toContain('sets itself: Connection, Content-Length, Accept-Encoding');
		expect(notes(r)).toContain('“Expect:” only stops curl');
		expect(notes(r)).toContain('left out: nonsense');
		// Without --compressed, this header was the command's own choice.
		expect(headers(parseCurl(`curl ${url} -H 'Accept-Encoding: br'`))).toEqual({ 'Accept-Encoding': 'br' });
	});

	it('reads form fields, files, types and quoted names', () => {
		const r = parseCurl(`curl ${url} -H 'Content-Type: multipart/form-data' -F name=Asha -F 'cut=a;b' -F 'photo=@/tmp/p.png;type=image/png' -F 'doc=@"a;b.txt";filename="x \\"y\\".txt"' -F 'in=<note.txt' -F 't=x;type=text/plain;charset=utf-8' --form-string 'raw=@a;b'`);
		expect(r.body).toEqual({
			kind: 'form',
			fields: [
				{ name: 'name', text: 'Asha' }, { name: 'cut', text: 'a' }, { name: 'photo', file: '/tmp/p.png', filename: 'p.png', type: 'image/png' },
				{ name: 'doc', file: 'a;b.txt', filename: 'x "y".txt' }, { name: 'in', file: 'note.txt', inline: true }, { name: 't', text: 'x', type: 'text/plain;charset=utf-8' },
				{ name: 'raw', text: '@a;b' }
			]
		});
		expect(r.headers).toEqual([]);
		expect(notes(r)).toContain('-F cut at the first semicolon');
	});
});

describe('generated code', () => {
	const nasty = `'"\\ \`\${x} #{y} $z %s </script> \n\t\u0007\u2028 ₹🍱`;
	const quoted = `$'${nasty.replace(/[\\']/g, '\\$&')}'`;

	it('sends exactly what the command says from JavaScript', async () => {
		const { url: to, init } = await sent(`curl '${url}?q=%20' -H ${quoted.replace('\n\t\u0007\u2028', '')} -H 'X-Q: ${'a"b`${c}'}' --data-raw ${quoted}`);
		expect(to).toBe(`${url}?q=%20`);
		expect(init).toMatchObject({ method: 'POST', body: nasty });
		expect(init.headers!['X-Q']).toBe('a"b`${c}');
		expect((await sent(`curl -u 'me:p"w' ${url}`)).init.headers!.Authorization).toBe(`Basic ${btoa('me:p"w')}`);
		expect((await sent(`curl -u 'me:पास' ${url}`)).init.headers!.Authorization).toBe(`Basic ${Buffer.from('me:पास').toString('base64')}`);
	});

	it('escapes strings by each language’s own rules', () => {
		const line = (language: string, start: RegExp) => generateCode(parseCurl(`curl ${url} --data-raw ${quoted}`), language).code.split('\n').find((l) => start.test(l))!;
		const common = `\\"\\\\ \`\${x} #{y} $z %s </script> \\n\\t\\u0007\\u2028 ₹🍱`;
		expect(line('python', /data=/)).toBe(`    data="'${common}".encode(),`);
		expect(line('go', /NewReader/)).toBe(`\tbody := strings.NewReader("'${common}")`);
		expect(line('csharp', /ByteArrayContent/)).toBe(`request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes("'${common}"));`);
		// Java turns \u000a into a real line break before it reads the string.
		expect(line('java', /ofString\("/)).toContain(`"'${common.replace('\\u0007', '\\007')}"`);
		// PHP and Ruby fill in $ and #{ inside double quotes.
		expect(line('php', /POSTFIELDS/)).toContain(`"'\\"\\\\ \`\\\${x} #{y} \\$z %s </script> \\n\\t\\u{7}\\u{2028} ₹🍱"`);
		expect(line('ruby', /request.body/)).toContain(`"'\\"\\\\ \`\${x} \\#{y} $z %s </script> \\n\\t\\u0007\\u2028 ₹🍱"`);
		const plain = (language: string) => generateCode(parseCurl(`curl ${url} -d '$a #{b} \\ "c"'`), language).code;
		expect(plain('php')).toContain(`'$a #{b} \\\\ "c"'`);
		expect(plain('ruby')).toContain(`'$a #{b} \\\\ "c"'`);
	});

	it('gives every language a program for a common request, and notes for what each can’t do', () => {
		const r = parseCurl(`curl -k -x http://proxy:8080 --digest -u a:b -m 3 --connect-timeout 1 --max-redirs 2 -L ${url} -H 'Host: other.example' -d a=1`);
		for (const { id } of CURL_LANGUAGES) {
			const { code, notes: list } = generateCode(r, id);
			expect(code, id).toContain('api.example.com/v1');
			expect(code.endsWith('\n'), id).toBe(true);
			// PHP uses curl itself, so it alone can do everything here.
			expect(list.length > 0, id).toBe(id !== 'php');
		}
		const noted = (id: string) => notes(generateCode(r, id));
		expect(noted('javascript')).toMatch(/Digest sign-in was left out[\s\S]*-k was left out[\s\S]*--proxy was left out/);
		expect(noted('java')).toMatch(/doesn’t allow these headers[\s\S]*Host/);
		expect(noted('ruby')).toContain('-L was left out');
		expect(notes(generateCode(parseCurl(`curl ${url}`), 'python'))).toContain('stops at a redirect');
		expect(notes(generateCode(parseCurl(`curl ${url}`), 'php'))).toBe('');
		expect(() => generateCode(parseCurl(`curl ${url} -F a=b`), 'java')).toThrow(/Java/);
		expect(() => generateCode(r, 'toString')).toThrow(ToolError);
	});

	it('writes addresses Java and Ruby accept', () => {
		const r = parseCurl(`curl -g 'https://example.com/a[1]?f[x]={y}|z'`);
		for (const id of ['java', 'ruby']) expect(generateCode(r, id).code).toContain('https://example.com/a%5B1%5D?f%5Bx%5D=%7By%7D%7Cz');
		expect(generateCode(parseCurl('curl http://[::1]:8080/'), 'java').code).toContain('http://[::1]:8080/');
	});
});

describe('secrets in a command', () => {
	const secrets = ['hunter2', 'sess-8f3a9b2c', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln', 'k3y-9981aa', 'ghp_abcdefghijklmnopqrstuvwxyz0123', 'pr0xypw', 'sk-abcdefghijklmnopqrst123', 'f0rm-t0ken'];
	const [password, cookie, jwt, key, github, proxy, openai, form] = secrets as [string, string, string, string, string, string, string, string];

	it('finds them wherever they are and hides every one in every language', () => {
		const commands = [
			`curl -u me:${password} -b 'sid=${cookie}' '${url}?api_key=${key}&page=2' -H 'Authorization: Bearer ${jwt}' -H 'X-Note: uses ${github}' -x http://u:${proxy}@proxy:80 -d '{"password":"${password}","tokens":12,"note":"${openai}"}'`,
			`curl ${url} -F 'access_token=${form}' -F 'note=see ${github}'`,
			`curl 'https://me:${password}@example.com/${jwt}' -d 'user=a&password=${password}'`,
			`curl ${url} -d client_secret= -d @f -d 'client_secret=${key}'`
		];
		for (const command of commands) {
			const { hidden, found } = hideSecrets(parseCurl(command));
			expect(found.length, command).toBeGreaterThan(0);
			for (const { id } of CURL_LANGUAGES) {
				let code = '';
				try {
					code = generateCode(hidden, id).code;
				} catch (e) {
					expect(e).toBeInstanceOf(ToolError);
				}
				for (const secret of secrets) expect(code, `${id}: ${command}`).not.toContain(secret);
			}
			// Saying where a secret is must not repeat it.
			const report = secretSummary(found).map((s) => `${s.label} ${renderMessage(s.where)}`).join('\n');
			for (const secret of secrets) expect(report).not.toContain(secret);
		}
		const { hidden, found } = hideSecrets(parseCurl(commands[0]!));
		expect(hidden.url).toBe(`${url}?api_key=YOUR_API_KEY&page=2`);
		expect(headers(hidden).Authorization).toBe('Bearer YOUR_TOKEN');
		expect(text(hidden)).toBe('{"password":"YOUR_PASSWORD","tokens":12,"note":"YOUR_API_KEY"}');
		expect(secretSummary(found).map((s) => renderMessage(s.where))).toEqual(expect.arrayContaining(['“api_key” in the address', 'The Authorization header', 'The Cookie header', 'The -u sign-in', 'The proxy sign-in', '“password” in the body']));
	});

	it('finds them inside forms, XML and JSON as text, and keeps everything else', () => {
		const hidden = (body: string) => text(hideSecrets(parseCurl(`curl ${url} --data-raw $'${body.replace(/[\\']/g, '\\$&').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`)).hidden);
		const form = (password: string) => `------Web\r\nContent-Disposition: form-data; name="user"\r\n\r\nasha\r\n------Web\r\nContent-Disposition: form-data; name="password"\r\nContent-Type: text/plain\r\n\r\n${password}\r\n------Web--\r\n`;
		expect(hidden(form("hunter2 it's"))).toBe(form('YOUR_PASSWORD'));
		expect(hidden('<s:Login a="1"><s:User>asha</s:User><s:Password Type="x">hunter2</s:Password></s:Login>')).toBe('<s:Login a="1"><s:User>asha</s:User><s:Password Type="x">YOUR_PASSWORD</s:Password></s:Login>');
		expect(hidden('{"otp":123456, "session": 2, "body":"{\\"password\\":\\"hunter2\\",\\"n\\":1}", "list":["{\\"pin\\":4821}"]}')).toBe('{"otp":"YOUR_CODE", "session": 2, "body":"{\\"password\\":\\"YOUR_PASSWORD\\",\\"n\\":1}", "list":["{\\"pin\\":\\"YOUR_PASSWORD\\"}"]}');
		expect(hidden(`a=1&data=${encodeURIComponent('{"password":"hunter2","page":2}')}&b=2`)).toBe(`a=1&data=${encodeURIComponent('{"password":"YOUR_PASSWORD","page":2}')}&b=2`);
		// Text that only looks like a name and a value.
		for (const body of ['{"note":"say \\"password\\": \\"x\\""}', '{"a":"\\\\","b":"password"}', '{"password":', '["password","hunter"]', '{"open":"never closed', '<p>password</p>']) expect(hidden(body), body).toBe(body);
	});

	it('does not cry wolf over variables, placeholders and harmless names', () => {
		for (const command of [
			`curl ${url} -H "Authorization: Bearer $TOKEN" -u "me:$PASS"`, `curl ${url} -H 'Authorization: Bearer <token>'`, `curl '${url}?api_key=YOUR_API_KEY&code=IN&state=open&key=name'`,
			`curl ${url} -d '{"max_tokens":100,"token_type":"Bearer","author":"me"}'`, `curl ${url} -H 'Authorization: Bearer {{token}}'`, `curl ${url} -H 'X-Docs: Basic access authentication'`
		]) expect(hideSecrets(parseCurl(command)).found, command).toEqual([]);
	});

	it('recognises names in any style, and ambiguous ones by their value', () => {
		for (const [name, kind] of [
			['X-Api-Key', 'key'], ['accessToken', 'token'], ['refresh_token', 'token'], ['client-secret', 'key'], ['PHPSESSID', 'session'], ['X-Amz-Signature', 'signature'], ['set-cookie', 'cookie'],
			['X-CSRF-Token', 'token'], ['Proxy-Authorization', 'token'], ['userPassword', 'password'], ['otp', 'code'], ['SAMLResponse', 'token']
		] as const) expect(secretName(name), name).toBe(kind);
		for (const name of ['author', 'max_tokens', 'token_type', 'Content-Type', 'page', 'authority', 'keyboard', 'passenger', 'monkey', 'sidebar', 'design']) expect(secretName(name), name).toBeNull();
		expect(secretField('code', 'IN')).toBeNull();
		expect(secretField('code', '4/0AX4XfWh2x9aBcD')).toBe('code');
		expect(looksRandom('2026-06-10T10:00:00.000Z')).toBe(false);
		expect(looksRandom('introductory-offers-page')).toBe(false);
		expect(secretFormat('AKIAIOSFODNN7EXAMPLE')).toBe('key');
		expect(secretFormat('-----BEGIN RSA PRIVATE KEY-----\nabc')).toBe('key');
		expect(secretFormat('plain words')).toBeNull();
	});
});
