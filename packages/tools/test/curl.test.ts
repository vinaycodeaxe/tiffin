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

	it('tells the shells apart by signs outside quotes, not by what is in the data', () => {
		for (const [command, body] of [
			// JSON, sed and grep can have a caret and a quote in Bash.
			[`curl -s '${url}' -d '{"user":"asha"}' | sed -E 's/.*"token":"([^"]+)".*/\\1/'`, '{"user":"asha"}'],
			[`curl '${url}' -d '{"a":2,"op":"^","b":3}'`, '{"a":2,"op":"^","b":3}'], [`curl ${url} -d '{"note":"a ^"}' -H "X: ^"`, '{"note":"a ^"}'],
			[`curl "${url}" -d a | grep ^"HTTP"`, 'a'], [`curl ${url} -d 'it'\\''s "^"'`, `it's "^"`], [`curl ${url} --data-raw $'it\\'s ^"x"'`, `it's ^"x"`], [`curl ${url} -d 'It''s'`, 'Its'],
			['curl ' + url + ' -d "use \\`npm\\` and it\\`s fine"', 'use `npm` and it`s fine'],
			// Windows' own prompts, and curl.exe with paths and quotes that Bash would change.
			[`C:\\Users\\asha>curl ${url} -d "{\\"a\\":1}"`, '{"a":1}'], [`curl.exe ${url} -H "X: \\"1\\"" -d @C:\\data\\a.json`, '<C:\\data\\a.json>'],
			// curl.exe and backslashes at the ends of lines mean Bash on Windows.
			[`curl.exe ${url} \\\n -d 'It''s'`, 'Its']
		] as const) {
			const r = parseCurl(command);
			expect(text(r), command).toBe(body);
			expect(r.url, command).toBe(url);
		}
		expect(notes(parseCurl(`curl "${url}?q=%E0%A4%86" ^\n -H "X: %TOKEN%"`))).toBe('Fill in %TOKEN%. A shell would replace these before running curl.');
		expect(notes(parseCurl(`curl "${url}" ^\n -d a > out.json`))).toContain('instead of saving it');
	});

	it('reads PowerShell quotes, backtick escapes and blocks of lines', () => {
		for (const [command, body] of [
			[`curl.exe ${url} -d 'It''s'`, "It's"], [`curl ${url} \`\n  -d 'It''s'`, "It's"], [`PS C:\\Users\\asha> curl ${url} -d 'It''s'`, "It's"],
			['curl.exe ' + url + ' -d "costs `$5"', 'costs $5'], ['curl ' + url + ' -d "{`"a`":1}"', '{"a":1}'], [`curl.exe ${url} -d "{""a"":1}"`, '{"a":1}'],
			['curl.exe ' + url + ' -d "a`nb`tc``"', 'a\nb\tc`'], ['curl.exe ' + url + ' -d `@C:\\data\\a.json', '<C:\\data\\a.json>'],
			[`curl.exe ${url} -d @'\n{"a":"It's"}\n'@ -X POST`, `{"a":"It's"}`], [`curl.exe ${url} -d @"\n{"a":"$name", "b":"\`$5"}\n"@`, '{"a":"$name", "b":"$5"}'],
			// Windows' own PowerShell needs a backslash before each quote, and version 7.3 doesn't.
			[`curl.exe ${url} -d '{"a":"say \\"hi\\""}'`, '{"a":"say \\"hi\\""}'], [`curl.exe ${url} -d '{\\"a\\":\\"say \\\\\\"hi\\\\\\"\\"}'`, '{"a":"say \\"hi\\""}']
		] as const) expect(text(parseCurl(command)), command).toBe(body);
		expect(notes(parseCurl(`curl.exe ${url} -H "Authorization: Bearer $env:TOKEN" 2>$null`))).toBe('Fill in $env:TOKEN. A shell would replace these before running curl.');
		for (const cut of [`curl.exe ${url} -d 'It''s`, `curl.exe ${url} -d @'\n{}`, `curl.exe ${url} -d @"\n{}`]) expect(() => parseCurl(cut), cut).toThrow(/never closed/);
	});

	it('skips what comes before curl and says what it left out after it', () => {
		expect(parseCurl(`$ curl ${url}`).url).toBe(url);
		expect(parseCurl(`cd /tmp && export A=1\ncurl ${url}`).url).toBe(url);
		expect(notes(parseCurl(`curl ${url} | jq .`))).toContain('after | was left out');
		expect(notes(parseCurl(`curl -s ${url} > out.json`))).toContain('instead of saving it');
		expect(notes(parseCurl(`curl ${url} 2>/dev/null`))).not.toMatch(/saving|first command/);
		expect(notes(parseCurl(`curl ${url}\ncurl ${url}/2`))).toContain('Only the first command');
		expect(parseCurl(`curl ${url} # get it`).url).toBe(url);
		expect(notes(parseCurl(`curl ${url} -d @- < body.json \\`))).toBe('The command reads its body from another program. Add the body yourself.');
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
			['', /Paste/], ['wget https://example.com', /Start with/], [`curl -Uri ${url} -Method POST -Body '{}'`, /“-Uri” isn’t a curl option/], [`curl ${url} -headers @{ Accept = 'text/html' }`, /“-headers” isn’t a curl option/], ['curl', /no address/], [`curl '${url}`, /never closed/], [`curl "${url}`, /never closed/],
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
			long('"'), `curl ${long("'a'")}`, `curl "${long('$(')}"`, `curl https://e.com -d "${long('$(cat <<A\n')}"`, `curl https://e.com -d "$(cat <<A\n${long('\n')}b\nA\n)"`, `curl https://e.com -d "$(cat <<A\nA${long(' ')}b"`, `curl https://e.com ${long('\\\n')}`, `curl ^"${long('\\')}^"`, `curl${long('\n')}https://e.com`,
			`curl https://e.com -H 'X: a${long(' ')}b'`, `curl 'https://e.com/${long('[{')}'`, `curl https://e.com -d '{"${long('\\')}":"x"}'`,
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

	it('names an uploaded file in the address when curl does', () => {
		// Checked against curl 8.14 itself.
		for (const [command, to] of [
			['-T cv.pdf https://a.example', 'https://a.example/cv.pdf'], ['-T cv.pdf a.example', 'http://a.example/cv.pdf'], [`-T 'my docs/CV (1)+.pdf' 'https://a.example/up/#top'`, 'https://a.example/up/CV%20%281%29%2B.pdf#top'],
			['-T cv.pdf https://a.example --url-query a=1', 'https://a.example/cv.pdf?a=1'], ['-T cv.pdf https://a.example/up', 'https://a.example/up'], [`-T cv.pdf 'https://a.example/up/?to=/'`, 'https://a.example/up/?to=/']
		] as const) expect(parseCurl(`curl ${command}`).url, command).toBe(to);
	});

	it('takes the backslashes out of an address that browsers put before brackets', async () => {
		const list = 'as a list of addresses';
		const chrome = String.raw`curl --url 'https://a.example/orders?filter\[status\]=open&ids\[\]=7' -H 'accept: application/json'`;
		expect((await sent(chrome)).url).toBe('https://a.example/orders?filter[status]=open&ids[]=7');
		expect(notes(parseCurl(chrome))).not.toContain(list);
		for (const [command, to, noted] of [
			[String.raw`curl --url ^"https://a.example/?ids^\[^\]=7^&q=^\{a^\}^" ^` + '\n -H ^"a: b^"', 'https://a.example/?ids[]=7&q={a}', false], [String.raw`curl $'https://a.example/?ids\[\]=it\'s'`, "https://a.example/?ids[]=it's", false],
			[`curl 'https://a.example/?ids[]=7'`, 'https://a.example/?ids[]=7', true], [String.raw`curl 'https://a.example/?ids\[\]=7&q={1,2}'`, 'https://a.example/?ids[]=7&q={1,2}', true],
			// With -g curl sends both as they are, and it never looks at what -G adds or at an IPv6 address.
			[String.raw`curl -sg 'https://a.example/?ids\[\]=[7]'`, String.raw`https://a.example/?ids\[\]=[7]`, false], [String.raw`curl -G 'https://a.example/?ids\[\]=7' -d 'q\[\]={1}'`, String.raw`https://a.example/?ids[]=7&q\[\]={1}`, false], ['curl http://[::1]:8080/', 'http://[::1]:8080/', false]
		] as const) {
			expect(parseCurl(command).url, command).toBe(to);
			expect(notes(parseCurl(command)).includes(list), command).toBe(noted);
		}
	});

	it('joins data, encodes it on request and moves it into the address with -G', () => {
		expect(text(parseCurl(`curl ${url} -d a=1 -d b=2 --data-urlencode 'c=x & y' --data-urlencode '=é'`))).toBe('a=1&b=2&c=x+%26+y&%C3%A9');
		expect(parseCurl(`curl -G '${url}?a=1#top' -d b=2 --data-urlencode 'q=c d'`)).toMatchObject({ method: 'GET', url: `${url}?a=1&b=2&q=c+d#top`, body: null });
		expect(parseCurl(`curl ${url} --url-query q=1 --url-query +raw%20`).url).toBe(`${url}?q=1&raw%20`);
	});

	it('sends what curl sends when part of the request comes from elsewhere or is switched off', () => {
		const form = 'application/x-www-form-urlencoded';
		const request = (rest: string) => {
			const { method, headers: list, body, auth } = parseCurl(`curl ${url} ${rest}`);
			return { method, headers: Object.fromEntries(list), body: body && text({ body } as CurlRequest), auth: auth?.user };
		};
		// Checked against curl 8.14 itself.
		const checked: [rest: string, wanted: { method?: string; body?: string; auth?: string }, headers?: Record<string, string>][] = [
			[`-H 'Content-Type:' --data-binary @file.bin`, { method: 'POST', body: '<file.bin>' }, {}], [`-H 'Content-Type:' --json '{}'`, { body: '{}' }, { Accept: 'application/json' }],
			['-d @-', { method: 'POST', body: '' }, { 'Content-Type': form }], ['--json @-', { method: 'POST', body: '' }],
			[`--data-urlencode 'a@b=c d'`, { method: 'POST', body: 'a@b=c+d' }], ['--data-urlencode n@file.txt', { method: 'POST', body: 'n=' }],
			[`-d a=1 --json '{}'`, { body: 'a=1{}' }], [`-d '' -d b`, { body: 'b' }],
			[`-H 'User-Agent: mine' -A other -H 'Cookie: a=1' -b b=2`, {}, { 'User-Agent': 'mine', Cookie: 'a=1' }], [`-A one -A ''`, {}, {}],
			[`-u me:pw -H 'Authorization: Bearer x'`, { auth: undefined }, { Authorization: 'Bearer x' }], ['-u me:pw --oauth2-bearer x', { auth: undefined }, { Authorization: 'Bearer x' }]
		];
		for (const [rest, wanted, list] of checked) {
			expect(request(rest), rest).toMatchObject(wanted);
			if (list) expect(request(rest).headers, rest).toEqual(list);
		}
		expect(notes(parseCurl(`curl ${url} -A ''`))).toContain('“User-Agent:” only stops curl');
		expect(parseCurl(`curl -G -d @- ${url}`).url).toBe(url);
		for (const rest of ['-G --url-query a=1 -d b=2', '-G -d b=2 --url-query a=1']) {
			expect(parseCurl(`curl ${url} ${rest}`).url, rest).toBe(`${url}?b=2`);
			expect(notes(parseCurl(`curl ${url} ${rest}`)), rest).toBe('Not converted: --url-query. The code leaves this out.');
		}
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
		// What's left out may be a token, so the note only shows how it starts.
		for (const [header, start] of [['Bearer ab12cd34ef56', 'Bearer…'], ['Authorization=Bearer ab12cd34ef56', 'Authorization…'], ['ab12cd34ef56', 'ab…'], ['X-Tökén: ab12cd34ef56', 'X-Tökén…'], ['{"Authorization": "Bearer ab12cd34ef56"}', '{"Authorization…']])
			expect(notes(hideSecrets(parseCurl(`curl ${url} -H '${header}'`)).hidden), header).toBe(`This header isn’t written as “Name: value”, so it was left out: ${start}`);
		// Without --compressed, this header was the command's own choice.
		expect(headers(parseCurl(`curl ${url} -H 'Accept-Encoding: br'`))).toEqual({ 'Accept-Encoding': 'br' });
	});

	it('reads form fields, files, types and quoted names', () => {
		const r = parseCurl(`curl ${url} -H 'Content-Type: multipart/form-data' -F name=Asha -F 'cut=a;b' -F 'photo=@/tmp/p.png;type=image/png' -F 'doc=@"a;b.txt";filename="x \\"y\\".txt"' -F 'in=<note.txt' -F 't=x;type=text/plain;charset=utf-8' --form-string 'raw=@a;b'`);
		expect(r.body).toEqual({
			kind: 'form',
			fields: [
				{ name: 'name', text: 'Asha' }, { name: 'cut', text: 'a' }, { name: 'photo', file: '/tmp/p.png', filename: 'p.png', type: 'image/png' },
				{ name: 'doc', file: 'a;b.txt', filename: 'x "y".txt', type: 'text/plain' }, { name: 'in', file: 'note.txt', inline: true }, { name: 't', text: 'x', type: 'text/plain;charset=utf-8' },
				{ name: 'raw', text: '@a;b' }
			]
		});
		expect(r.headers).toEqual([]);
		expect(notes(r)).toContain('-F cut at the first semicolon');
	});

	it('gives form files the types curl gives them, and says which parts it left out', () => {
		const field = (value: string) => {
			const r = parseCurl(`curl ${url} -F '${value}'`);
			return { ...(r.body?.kind === 'form' ? r.body.fields[0] : {}), notes: notes(r) };
		};
		expect(field('f=@/tmp/P.PNG')).toMatchObject({ file: '/tmp/P.PNG', type: 'image/png' });
		expect(field('f=@a.png;filename=b.pdf')).toMatchObject({ type: 'application/pdf' });
		expect(field('f=@data.constructor')).toMatchObject({ type: 'application/octet-stream' });
		expect(field('f=<page.html')).toMatchObject({ inline: true, type: 'text/html' });
		expect(field('f=<note.txt')).toEqual({ name: 'f', file: 'note.txt', inline: true, notes: '' });
		expect(field('f=@a.png, b.png')).toMatchObject({ file: 'a.png', type: 'image/png', notes: '-F f: “b.png” was left out.' });
		expect(field('f=@-;filename=x.bin')).toMatchObject({ text: '', filename: 'x.bin', notes: 'The command reads its body from another program. Add the body yourself.' });
		// Spaces around a value count only inside quotes.
		expect(field('f=  a b ')).toMatchObject({ text: 'a b' });
		expect(field('f="  a b "')).toMatchObject({ text: '  a b ' });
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

	it('sends headers in any script as curl does, or says it can’t', async () => {
		const command = `curl ${url} -H 'X-Name: आशा é' -H 'X-B: b'`;
		const { headers: list } = (await sent(command)).init;
		// fetch takes one character per byte, and refuses any above 255.
		expect(Buffer.from(new Headers(list).get('x-name')!, 'latin1').toString()).toBe('आशा é');
		// No library takes a name like this.
		expect(notes(parseCurl(`curl ${url} -H 'X-आ: 1'`))).toContain('left out: X-आ…');
		const made = (id: string) => generateCode(parseCurl(command), id);
		expect(made('python').code).toContain('"X-Name": "आशा é".encode(),');
		for (const id of ['java', 'csharp']) {
			expect(made(id).code, id).not.toContain('आशा');
			expect(made(id).code, id).toContain('"X-B", "b"');
			expect(notes(made(id)), id).toMatch(/X-Name[^.]* left out|left out: X-Name/);
		}
	});

	it('adds no content type of its own, or says that the library does', async () => {
		const command = `curl ${url} -X DELETE -H 'Content-Type:' -d 'a=é'`;
		const { body } = (await sent(command)).init;
		expect(new Request(url, { method: 'DELETE', body: body as BodyInit }).headers.get('content-type')).toBeNull();
		expect(new TextDecoder().decode(body as unknown as Uint8Array)).toBe('a=é');
		expect(notes(generateCode(parseCurl(command), 'ruby'))).toContain('Ruby adds “Content-Type');
		const part = parseCurl(`curl ${url} -F 'page=<page.html'`);
		expect(generateCode(part, 'javascript').code).toContain(`{ type: 'text/html' }`);
		expect(generateCode(part, 'go').code).toContain('"Content-Type": {"text/html"}');
		expect(notes(generateCode(part, 'ruby'))).toContain('-F page: “type=text/html” was left out.');
	});

	it('escapes strings by each language’s own rules', () => {
		const line = (language: string, start: RegExp) => generateCode(parseCurl(`curl ${url} --data-raw ${quoted}`), language).code.split('\n').find((l) => start.test(l))!;
		const common = `\\"\\\\ \`\${x} #{y} $z %s </script> \\n\\t\\u0007\\u2028 ₹🍱`;
		expect(line('python', /data=/)).toBe(`    data="'${common}".encode(),`);
		expect(line('go', /NewReader/)).toBe(`\tbody := strings.NewReader("'${common}")`);
		expect(line('csharp', /ByteArrayContent/)).toBe(`request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes("'${common}"));`);
		// Go refuses a byte order mark that isn't the first character of a file.
		expect(generateCode(parseCurl(`curl ${url} -d 'a\ufeffb'`), 'go').code).toContain('NewReader("a\\ufeffb")');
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
		expect(secretSummary(found).map((s) => renderMessage(s.where))).toEqual(expect.arrayContaining(['“api_key” in the address', 'The Authorization header', 'The Cookie header', 'The proxy sign-in', '“password” in the body']));
		expect(secretSummary(hideSecrets(parseCurl(commands[2]!)).found).map((s) => renderMessage(s.where))).toContain('The -u sign-in');
	});

	it('finds them inside forms, XML and JSON as text, and keeps everything else', () => {
		const hidden = (body: string) => text(hideSecrets(parseCurl(`curl ${url} --data-raw $'${body.replace(/[\\']/g, '\\$&').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`)).hidden);
		const form = (password: string) => `------Web\r\nContent-Disposition: form-data; name="user"\r\n\r\nasha\r\n------Web\r\nContent-Disposition: form-data; name="password"\r\nContent-Type: text/plain\r\n\r\n${password}\r\n------Web--\r\n`;
		expect(hidden(form("hunter2 it's"))).toBe(form('YOUR_PASSWORD'));
		expect(hidden('<s:Login a="1"><s:User>asha</s:User><s:Password Type="x">hunter2</s:Password></s:Login>')).toBe('<s:Login a="1"><s:User>asha</s:User><s:Password Type="x">YOUR_PASSWORD</s:Password></s:Login>');
		expect(hidden('{"otp":123456, "session": 2, "body":"{\\"password\\":\\"hunter2\\",\\"n\\":1}", "list":["{\\"pin\\":4821}"]}')).toBe('{"otp":"YOUR_CODE", "session": 2, "body":"{\\"password\\":\\"YOUR_PASSWORD\\",\\"n\\":1}", "list":["{\\"pin\\":\\"YOUR_PASSWORD\\"}"]}');
		expect(hidden(`a=1&data=${encodeURIComponent('{"password":"hunter2","page":2}')}&b=2`)).toBe(`a=1&data=${encodeURIComponent('{"password":"YOUR_PASSWORD","page":2}')}&b=2`);
		// Text that only looks like a name and a value.
		for (const body of ['{"note":"say \\"password\\" twice"}', '{"a":"\\\\","b":"password"}', '{"password":', '["password","hunter"]', '{"open":"never closed', '<p>password</p>']) expect(hidden(body), body).toBe(body);
	});

	it('finds them in queries, pairs, lists, attributes, settings and addresses of any kind', () => {
		const query = 'mutation { login(email: "a@b.c", password: "hunter2") { token } }';
		const hidden = (body: string, option = '--data-raw') => {
			const request = parseCurl(`curl ${url} ${option} $'${body.replace(/[\\']/g, '\\$&').replace(/\n/g, '\\n')}'`);
			return text(hideSecrets(request).hidden)!;
		};
		for (const [body, wanted] of [
			[JSON.stringify({ query }), JSON.stringify({ query: query.replace('hunter2', 'YOUR_PASSWORD') })], ['{ login(token: "ab12cd34ef56") { id } }', '{ login(token: "YOUR_TOKEN") { id } }'],
			['[{"name":"user","value":"asha"},{"value":"hunter2","name":"password"}]', '[{"name":"user","value":"asha"},{"value":"YOUR_PASSWORD","name":"password"}]'], ['{"password":{"value":"hunter2"}}', '{"password":{"value":"YOUR_PASSWORD"}}'],
			['{"tokens":["ab12cd34ef56", "ba21dc43fe65"],"page":2}', '{"tokens":["YOUR_TOKEN", "YOUR_TOKEN"],"page":2}'], ['<login user="asha" password="hunter2"/>', '<login user="asha" password="YOUR_PASSWORD"/>'],
			['password: hunter2', 'password: YOUR_PASSWORD'], ['link: https://a.example/?b=1\nlogin:\n  user: asha\n  password: hunter2\nend: yes', 'link: https://a.example/?b=1\nlogin:\n  user: asha\n  password: YOUR_PASSWORD\nend: yes'],
			['{"uri":"mongodb+srv://asha:hunter2@a.example/db"}', '{"uri":"mongodb+srv://asha:YOUR_PASSWORD@a.example/db"}'],
			// JSON can write any letter of a name as a code.
			['{"pass\\u0077ord":"hunter2","contrase\\u00f1a":"hunter2"}', '{"pass\\u0077ord":"YOUR_PASSWORD","contrase\\u00f1a":"YOUR_PASSWORD"}'],
			// Settings end with their line, unless the next one goes on with the value.
			['USER=asha\nDB_PASSWORD=hunter2\nNOTE=two words\nEMPTY=', 'USER=asha\nDB_PASSWORD=YOUR_PASSWORD\nNOTE=two words\nEMPTY='], ['password=hunter2\nhunter2&page=2', 'password=YOUR_PASSWORD&page=2']
		] as const) expect(hidden(body), body).toBe(wanted);
		// curl writes the spaces of a query in a form as +.
		expect(new URLSearchParams(hidden(`query=${query}`, '--data-urlencode')).get('query')).toBe(query.replace('hunter2', 'YOUR_PASSWORD'));
	});

	it('finds keys given as a user’s name, and codes in any address', () => {
		for (const [command, secret, where] of [
			[`curl ${url} -u sk_test_${'4eC39HqLyjWDarjtT1zdp7dc'}: -d amount=2000`, 'sk_test_' + '4eC39HqLyjWDarjtT1zdp7dc', 'API key: The -u sign-in'], [`curl ${url} -u aB3dE5fG7hJ9kL1mN2pQ:X`, 'aB3dE5fG7hJ9kL1mN2pQ', 'API key: The -u sign-in'],
			[`curl ${url} -u ghp_${'abcdefghijklmnopqrstuvwxyz0123456789'}:x-oauth-basic`, 'ghp_abc', 'API key: The -u sign-in'], ['curl https://sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc@api.example.com/x', 'sk_live_4eC39', 'API key: The -u sign-in'], [`curl ${url} -x http://aB3dE5fG7hJ9kL1mN2pQ:@proxy:80`, 'aB3dE5fG7h', 'API key: The proxy sign-in'], [`curl ${url} -x 'http://asha:p@ssw0rd@proxy:80'`, 'ssw0rd', 'Password: The proxy sign-in'],
			[`curl ${url} -H 'referer: https://example.com/reset?token=ab12cd34ef56'`, 'ab12cd34ef56', 'Sign-in token: The referer header'], [`curl ${url} -H 'Sec-WebSocket-Protocol: bearer, ab12cd34ef56'`, 'ab12cd34ef56', 'Sign-in token: The Sec-WebSocket-Protocol header'],
			['curl https://hooks.slack.com/services/T01ABCDEF/B01ABCDEF/' + 'abCD1234efGH5678ijKL9012 -d x=1', 'abCD1234efGH', 'One-time code: The address'], [`curl https://discord.com/api/webhooks/123456789012345678/${'aB3dE5fG7h'.repeat(6)} -d x=1`, 'aB3dE5fG7h', 'Sign-in token: The address'],
			['curl https://api.telegram.org/bot123456789:AAE-abcdefghijklmnopqrstuvwxyz12345/getMe', 'AAE-abc', 'Sign-in token: The address'], ['curl https://example.com/verify/482913', '482913', 'One-time code: The address'],
			[`curl '${url}?next=https%3A%2F%2Fb.example%2Fcb%3Fotp%3D482913'`, '482913', 'One-time code: “otp” in the address'], [`curl ${url} -d 'a=1&next=https%3A%2F%2Fb.example%2Freset%2F3f9a8b7c6d5e4f3a'`, '3f9a8b7c', 'One-time code: The body'], [`curl ${url} --json '{"to":"https://b.example/?token=ab12cd34ef56"}'`, 'ab12cd34ef56', 'Sign-in token: “token” in the body'], [`curl ${url} -H 'X-Config: {"clientSecret":"ab12cd34ef56"}'`, 'ab12cd34ef56', 'API key: The X-Config header']
		] as const) {
			const { found, hidden } = hideSecrets(parseCurl(command));
			expect(secretSummary(found).map((s) => `${s.label}: ${renderMessage(s.where)}`), command).toContain(where);
			expect(generateCode(hidden, 'javascript').code, command).not.toContain(secret);
		}
		expect(hideSecrets(parseCurl(`curl 'https://a.example/reset/3f9a8b7c6d5e4f3a?next=https%3A%2F%2Fb.example%2F%3Ftoken%3Dab12&x=a%20b#t'`)).hidden.url).toBe('https://a.example/reset/YOUR_CODE?next=https%3A%2F%2Fb.example%2F%3Ftoken%3DYOUR_TOKEN&x=a%20b#t');
	});

	it('leaves out what a command inside the command gets, from the code and the notes', () => {
		const login = '$(login --as asha:hunter2)';
		const all = (command: string) => {
			const request = parseCurl(command);
			return JSON.stringify([request, notes(request), hideSecrets(request)]);
		};
		const request = parseCurl(`curl "${url}/me?who=${login}" -H "X-Who: ${login}" -H "X-Key: \${KEY:-hunter2}" -d "at=$(date +%s)&by=\`curl -u asha:hunter2 ${url}\`&token=ab12cd34ef56"`);
		expect(notes(request)).toBe('Fill in $(login ...), ${KEY}, $(date +%s), `curl ...`. A shell would replace these before running curl.');
		expect([request.url, headers(request)['X-Who'], text(request)]).toEqual([`${url}/me?who=$(login%20...)`, '$(login ...)', 'at=$(date +%s)&by=`curl ...`&token=ab12cd34ef56']);
		for (const command of [
			`curl "${url}" -d "report=$(mysql -uroot -phunter2 -e 'show status')"`, `curl -G ${url} -d "who=${login}"`, `curl ${url} --data-urlencode "who=${login}"`, `curl ${url} -d "by=$(login --as asha:hunter2 --token=ab12cd34ef56)"`,
			`curl ${url} -b "${login}"`, `curl ${url} -d "@${login}"`, `curl ${url} -H "@${login}"`, `curl ${url} -u "asha:\${PASS-hunter2}"`, `curl ${url} -d "\${ login --as asha:hunter2; }"`, `curl ${url} -d "$(cat a.txt\nlogin --as asha:hunter2)"`,
			`curl ${url} -d "$(login --note ')' --as asha:hunter2)"`, `curl.exe ${url} -d "$(Get-Item 'C:\\' | login hunter2)"`
		]) expect(all(command), command).not.toMatch(/hunter2|ab12cd34ef56/);
		// These say where a value comes from, so there's no secret to warn about.
		for (const value of ['$(cat token.txt)', '$(< token.txt)', '$(get-token --as me)', '`cat token.txt`', '${{ secrets.TOKEN }}', '${env:TOKEN}', '${TOKENS[0]}', '$((1 + 2))'])
			expect(hideSecrets(parseCurl(`curl ${url} -H "Authorization: Bearer ${value}"`)).found, value).toEqual([]);
		// In single quotes it's only text, which curl sends as it is.
		expect(hideSecrets(parseCurl(`curl ${url} -d 'token=${login}'`)).hidden.body).toMatchObject({ parts: [{ text: 'token=YOUR_TOKEN' }] });
		// Beside one of them, a secret is still a secret.
		for (const command of [
			`curl ${url} -H "Authorization: \${SCHEME} ab12cd34ef56gh78"`, `curl ${url} -u "asha:\${SALT}hunter2"`, `curl ${url} -H "Cookie: \${EXTRA}; sid=ab12cd34ef56gh78"`, `curl ${url} -u 'asha:\`hunter2'`, `curl ${url} -u 'asha:T(hunter2)'`, `curl ${url} -H "Authorization: Bearer \${{ secrets.TOKEN || 'hunter2' }}"`
		]) expect(JSON.stringify(hideSecrets(parseCurl(command)).hidden), command).not.toMatch(/hunter2|ab12cd34ef56gh78/);
	});

	it('takes the lines that a script gives to a command as the text they are', () => {
		const json = (from: string, password: string) => `{\n\t"from": "${from}",\n\t"note": "it's (a) \`test\`",\n\t"password": "${password}"\n}`;
		const bodyOf = (start: string, end: string, inside: string) => parseCurl(`curl ${url} --json "$(cat <<${start}\n${inside}\n${end}\n)"`);
		const request = bodyOf('EOF', 'EOF', json('$HOST', 'hunter2').replace(/`/g, '\\`'));
		expect(text(request)).toBe(json('$HOST', 'hunter2'));
		expect(notes(request)).toContain('Fill in $HOST.');
		expect(text(hideSecrets(request).hidden)).toBe(json('$HOST', 'YOUR_PASSWORD'));
		expect(text(bodyOf(`'END'`, 'END', json('$HOST', 'x')))).toBe(json('$HOST', 'x'));
		expect(text(bodyOf('-EOF', '\tEOF', '\t{\n\t\t"a": "$(login hunter2)"\n\t}\n'))).toBe('{\n"a": "$(login ...)"\n}');
	});

	it('does not cry wolf over variables, placeholders and harmless names', () => {
		for (const command of [
			`curl '${url}/users/507f1f77bcf86cd799439011/orders/550e8400-e29b-41d4-a716-446655440000?page=2'`, `curl ${url} -u asha:`, `curl ${url} --json '{"image":"/9j/${'4AAQSkZJRgABAQAAAQABAAD/'.repeat(100)}"}'`, `curl ${url} -d 'image=${'iVBORw0KGgoAAAANSUhEUgAA'.repeat(250)}'`, `curl ${url} -u 'asha@example.com:$PASS'`, `curl ${url} -H 'X-App: shop-web-2024 build/4.12.0'`, `curl ${url} -H 'Referer: https://shop.example.com/products/iphone-15-pro-256gb?page=2'`,
			`curl ${url} -H "Authorization: Bearer $TOKEN" -u "me:$PASS"`, `curl ${url} -H 'Authorization: Bearer <token>'`, `curl '${url}?api_key=YOUR_API_KEY&code=IN&state=open&key=name'`,
			// IDs in a query, types in a schema, titles, words, and addresses without a password.
			...['{ node(id: "MDQ6VXNlcjU4MzIzMQ==") { id } }', 'type Login {\\n  password: String!\\n  token: ID\\n}', '{"title":"Session: Welcome","tokens":["the","cat"],"auth":{"type":"basic"}}', '{"a":"ssh://git@a.example/x.git","b":"mongodb://asha:<password>@a.example"}', 'Session: Keynote\\nToken: see below'].map((body) => `curl ${url} -d $'${body}'`),
			`curl ${url} -d '{"max_tokens":100,"token_type":"Bearer","author":"me"}'`, `curl ${url} -H 'Authorization: Bearer {{token}}'`, `curl ${url} -H 'X-Docs: Basic access authentication'`
		]) expect(hideSecrets(parseCurl(command)).found, command).toEqual([]);
	});

	it('recognises names in any style, and ambiguous ones by their value', () => {
		for (const [name, kind] of [
			['X-Api-Key', 'key'], ['accessToken', 'token'], ['refresh_token', 'token'], ['client-secret', 'key'], ['PHPSESSID', 'session'], ['X-Amz-Signature', 'signature'], ['set-cookie', 'cookie'],
			['X-CSRF-Token', 'token'], ['Proxy-Authorization', 'token'], ['X-Authorization', 'token'], ['pw', 'password'], ['user[pass]', 'password'], ['contraseña', 'password'], ['verificationCode', 'code'], ['x-user-credentials', 'key'], ['userPassword', 'password'], ['otp', 'code'], ['SAMLResponse', 'token']
		] as const) expect(secretName(name), name).toBe(kind);
		for (const name of ['author', 'max_tokens', 'token_type', 'Content-Type', 'page', 'authority', 'keyboard', 'passenger', 'monkey', 'sidebar', 'design', 'token_endpoint', 'cookie_domain', 'password_hint', 'tokenExpiresAt', 'pincode', 'country_code', 'compass', 'secretary']) expect(secretName(name), name).toBeNull();
		expect(secretField('code', 'IN')).toBeNull();
		expect(secretField('code', '4/0AX4XfWh2x9aBcD')).toBe('code');
		expect(looksRandom('2026-06-10T10:00:00.000Z')).toBe(false);
		for (const plain of ['introductory-offers-page', 'samsung-galaxy-s24ultra-256gb', 'addRangeForNextLocation', 'covid19-vaccine-2021-india', '!1m4!1m3!1i12!2i2925!3i1816', '1703500000000.123456789']) expect(looksRandom(plain), plain).toBe(false);
		for (const random of ['3f9a8b7c6d5e4f3a', 'XE6wE17zmphl3KqAPFxO', 'Hpaavke2-Bsk_FtRRueUg', 'JBSWY3DPEHPK3PXPJBSWY3DP', 'cjld2cjxh0000qzrmn831i7rn', 'qWhZkDnVbSaPeLrUtX']) expect(looksRandom(random), random).toBe(true);
		expect(secretFormat('AKIAIOSFODNN7EXAMPLE')).toBe('key');
		expect(secretFormat('-----BEGIN RSA PRIVATE KEY-----\nabc')).toBe('key');
		expect(secretFormat('plain words')).toBeNull();
	});
});
