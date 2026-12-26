/** Source code that makes the request described by lib/curl.ts, using each language's usual HTTP client. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import {
	cleanAddress, cleanItems, isPlainHeader, plainName, randomness, replaceElements, replaceEntries, replaceLines, replaceParts, replaceQuoted, replaceTags, secretField, secretFormat, secretName, SECRET_LABELS, scrubFormats,
	type AddressRules, type SecretKind
} from '../security/secrets';
import { brief, type BodyPart, type CurlRequest, type FormField } from './curl';

export interface CodeLanguage {
	id: string;
	name: string;
	/** File extension for a download. */
	ext: string;
}

export const CURL_LANGUAGES: CodeLanguage[] = [
	{ id: 'javascript', name: 'JavaScript (fetch)', ext: 'mjs' },
	{ id: 'python', name: 'Python (requests)', ext: 'py' },
	{ id: 'php', name: 'PHP (cURL)', ext: 'php' },
	{ id: 'go', name: 'Go (net/http)', ext: 'go' },
	{ id: 'java', name: 'Java (HttpClient)', ext: 'java' },
	{ id: 'csharp', name: 'C# (HttpClient)', ext: 'cs' },
	{ id: 'ruby', name: 'Ruby (Net::HTTP)', ext: 'rb' }
];

export interface GeneratedCode {
	code: string;
	notes: UiMessage[];
}

// ── String literals ───────────────────────────────────────────────

const hex = (c: string, width: number) => c.charCodeAt(0).toString(16).padStart(width, '0');
const NAMED: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };
// Control characters, the separators that JavaScript once treated as line breaks, and a byte order mark, which Go refuses.
const CONTROL = /[\0-\x1f\x7f-\x9f\u2028\u2029\ufeff]/g;

const jsString = (s: string) => `'${s.replace(/[\\']/g, '\\$&').replace(CONTROL, (c) => NAMED[c] ?? `\\u${hex(c, 4)}`)}'`;
const pyString = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replace(CONTROL, (c) => NAMED[c] ?? `\\u${hex(c, 4)}`)}"`;
const csString = pyString;
const goString = pyString;
/** Java reads \u000a before it reads strings, so a line break written that way ends the line. Octal is safe. */
const javaString = (s: string) =>
	`"${s.replace(/[\\"]/g, '\\$&').replace(CONTROL, (c) => NAMED[c] ?? (c.charCodeAt(0) < 0x100 ? `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}` : `\\u${hex(c, 4)}`))}"`;
/** Single quotes keep $ and #{ from being filled in. Double quotes are needed only for control characters. */
const single = (s: string) => `'${s.replace(/[\\']/g, '\\$&')}'`;
const hasControl = (s: string) => s.search(CONTROL) >= 0;
const phpString = (s: string) => (hasControl(s) ? `"${s.replace(/[\\"$]/g, '\\$&').replace(CONTROL, (c) => NAMED[c] ?? `\\u{${hex(c, 1)}}`)}"` : single(s));
const rubyString = (s: string) => (hasControl(s) ? `"${s.replace(/[\\"#]/g, '\\$&').replace(CONTROL, (c) => NAMED[c] ?? `\\u${hex(c, 4)}`)}"` : single(s));

const ascii = (s: string) => /^[\0-\x7f]*$/.test(s);
/** Java and Ruby refuse characters that browsers and curl send as they are. */
function strictUrl(url: string): string {
	const { origin, href } = new URL(url);
	return origin + href.slice(origin.length).replace(/["<>\\^`{|}[\]\s]/g, encodeURIComponent);
}

// ── Shared pieces ─────────────────────────────────────────────────

const header = (r: CurlRequest, name: string) => r.headers.find(([n]) => n.toLowerCase() === name)?.[1];
const data = (r: CurlRequest) => (r.body?.kind === 'data' ? r.body.parts : null);
const fields = (r: CurlRequest) => (r.body?.kind === 'form' ? r.body.fields : null);
const onlyFile = (parts: BodyPart[]) => (parts.length === 1 && 'file' in parts[0]! ? parts[0].file : null);
const allText = (parts: BodyPart[]) => (parts.every((p) => 'text' in p) ? parts.map((p) => ('text' in p ? p.text : '')).join('') : null);
/** Neighbouring text joined, so code reads 'a=1&' + file rather than 'a=1' + '&' + file. */
function merged(parts: BodyPart[]): BodyPart[] {
	const out: BodyPart[] = [];
	for (const part of parts) {
		const last = out.at(-1);
		if (last && 'text' in last && 'text' in part) out[out.length - 1] = { text: last.text + part.text };
		else out.push(part);
	}
	return out;
}
const joined = (parts: BodyPart[], text: (s: string) => string, file: (s: string) => string, by = ' + ') =>
	merged(parts).map((p) => ('text' in p ? text(p.text) : file(p.file))).join(by);
const usesFiles = (r: CurlRequest) => !!data(r)?.some((p) => 'file' in p) || !!fields(r)?.some((f) => f.file !== undefined);
const indent = (lines: string[], by: string) => lines.map((l) => (l ? by + l : l));

const redirects = uiLabel('curl stops at a redirect unless you add -L. This code follows redirects.');
const noInsecure = uiLabel('-k was left out: this library can’t turn off certificate checks for one request.');
const namesBlob = (library: string, name: string) => phrase('{library} adds a file name to the form field “{name}” because it has a type.', { library, name });
const cannot = (option: string) => phrase('{option} was left out: this library has no matching setting.', { option });

// ── Languages ─────────────────────────────────────────────────────

function javascript(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const options: string[] = [];
	const setup: string[] = [];
	const imports: string[] = [];
	const readText = (path: string) => `await readFile(${jsString(path)}, 'utf8')`;
	const readBytes = (path: string) => `await readFile(${jsString(path)})`;
	if (usesFiles(r)) {
		imports.push(`import { readFile } from 'node:fs/promises';`, '');
		notes.push(uiLabel('This code reads a file, so run it with Node.js. A web page can’t open files by name.'));
	}
	if (r.method !== 'GET') options.push(`method: ${jsString(r.method)},`);
	// curl sends headers as UTF-8. fetch wants a string with one character for each byte.
	const headers = r.headers.map(([name, value]) =>
		`${/^[a-z_$][\w$]*$/i.test(name) ? name : jsString(name)}: ${ascii(value) ? jsString(value) : `String.fromCharCode(...new TextEncoder().encode(${jsString(value)}))`},`);
	if (r.auth?.digest) notes.push(uiLabel('Digest sign-in was left out: fetch only supports basic sign-in.'));
	else if (r.auth) {
		const pair = jsString(`${r.auth.user}:${r.auth.password}`);
		headers.push(`Authorization: 'Basic ' + ${ascii(r.auth.user + r.auth.password) ? `btoa(${pair})` : `Buffer.from(${pair}).toString('base64')`},`);
	}
	if (headers.length) options.push('headers: {', ...indent(headers, '  '), '},');
	const parts = data(r);
	const form = fields(r);
	if (r.body && /^(?:GET|HEAD)$/.test(r.method)) notes.push(phrase('The body was left out: fetch can’t send one with {method}.', { method: r.method }));
	else if (parts) {
		const file = onlyFile(parts);
		const text = joined(parts, jsString, (f) => `(${readText(f)})`);
		// Without a Content-Type header, fetch labels a string as text/plain.
		options.push(`body: ${file !== null ? readBytes(file) : header(r, 'content-type') === undefined ? `new TextEncoder().encode(${text})` : text},`);
	} else if (form) {
		setup.push('const form = new FormData();');
		for (const f of form) {
			const name = jsString(f.name);
			if (f.file === undefined && f.filename === undefined && !f.type) setup.push(`form.append(${name}, ${jsString(f.text ?? '')});`);
			else if (f.inline && f.filename === undefined && !f.type) setup.push(`form.append(${name}, ${readText(f.file!)});`);
			else {
				const source = f.file === undefined ? jsString(f.text ?? '') : readBytes(f.file);
				const blob = `new Blob([${source}]${f.type ? `, { type: ${jsString(f.type)} }` : ''})`;
				if (f.filename === undefined) notes.push(namesBlob('fetch', f.name));
				setup.push(`form.append(${name}, ${blob}${f.filename === undefined ? '' : `, ${jsString(f.filename)}`});`);
			}
		}
		setup.push('');
		options.push('body: form,');
	}
	if (r.timeout) options.push(`signal: AbortSignal.timeout(${Math.round(r.timeout * 1000)}),`);
	const locked = r.headers.map(([n]) => n).filter((n) => /^(?:cookie|user-agent|referer|origin|host|accept-encoding|accept-charset|date|dnt|sec-.+|proxy-.+)$/i.test(n));
	if (locked.length) notes.push(phrase('Web pages can’t set these headers, but Node.js can: {headers}.', { headers: locked.join(', ') }));
	if (!r.follow) notes.push(redirects);
	else if (r.maxRedirects !== null) notes.push(cannot('--max-redirs'));
	if (r.insecure) notes.push(noInsecure);
	if (r.proxy) notes.push(cannot('--proxy'));
	if (r.connectTimeout) notes.push(cannot('--connect-timeout'));
	const call = options.length ? [`const response = await fetch(${jsString(r.url)}, {`, ...indent(options, '  '), '});'] : [`const response = await fetch(${jsString(r.url)});`];
	return { code: [...imports, ...setup, ...call, '', 'console.log(response.status);', 'console.log(await response.text());', ''].join('\n'), notes };
}

function python(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const args = [`${pyString(r.url)},`];
	const known = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(r.method);
	if (!known) args.unshift(`${pyString(r.method)},`);
	// requests sends text as Latin-1, so anything else has to be encoded first.
	const encoded = (s: string) => `${pyString(s)}${ascii(s) ? '' : '.encode()'}`;
	if (r.headers.length) args.push('headers={', ...indent(r.headers.map(([n, v]) => `${pyString(n)}: ${encoded(v)},`), '    '), '},');
	const parts = data(r);
	const form = fields(r);
	const open = (path: string) => `open(${pyString(path)}, "rb")`;
	if (parts) {
		const text = allText(parts);
		if (text !== null) args.push(`data=${encoded(text)},`);
		else args.push(`data=${onlyFile(parts) === null ? joined(parts, (s) => `${pyString(s)}.encode()`, (f) => `${open(f)}.read()`) : open(onlyFile(parts)!)},`);
	} else if (form) {
		args.push('files=[');
		for (const f of form) {
			const value = f.file === undefined ? encoded(f.text ?? '') : `${open(f.file)}${f.inline ? '.read()' : ''}`;
			const filename = f.filename === undefined ? 'None' : pyString(f.filename);
			args.push(`    (${pyString(f.name)}, (${filename}, ${value}${f.type ? `, ${pyString(f.type)}` : ''})),`);
		}
		args.push('],');
	}
	const digest = r.auth?.digest;
	// Like the body, a sign-in is sent as Latin-1 unless it is already bytes.
	const secret = (s: string) => `${pyString(s)}${ascii(r.auth!.user + r.auth!.password) || digest ? '' : '.encode()'}`;
	if (r.auth) args.push(`auth=${digest ? 'HTTPDigestAuth' : ''}(${secret(r.auth.user)}, ${secret(r.auth.password)}),`);
	if (r.proxy) args.push(`proxies={"http": ${pyString(r.proxy)}, "https": ${pyString(r.proxy)}},`);
	if (r.timeout || r.connectTimeout) args.push(`timeout=${r.connectTimeout ? `(${r.connectTimeout}, ${r.timeout ?? 'None'})` : r.timeout},`);
	if (r.insecure) args.push('verify=False,');
	if (!r.follow && r.method !== 'HEAD') notes.push(redirects);
	if (r.follow && r.method === 'HEAD') args.push('allow_redirects=True,');
	if (r.follow && r.maxRedirects !== null) notes.push(cannot('--max-redirs'));
	if (r.timeout) notes.push(uiLabel('timeout limits each wait for data in requests, not the whole request.'));
	const call = `requests.${known ? r.method.toLowerCase() : 'request'}(`;
	const code = [
		'import requests',
		...(digest ? ['from requests.auth import HTTPDigestAuth'] : []),
		'',
		...(args.length === 1 ? [`response = ${call}${pyString(r.url)})`] : [`response = ${call}`, ...indent(args, '    '), ')']),
		'',
		'print(response.status_code)',
		'print(response.text)',
		''
	].join('\n');
	return { code, notes };
}

function php(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const options = ['CURLOPT_RETURNTRANSFER => true,'];
	if (r.method === 'HEAD') options.push('CURLOPT_NOBODY => true,');
	else if (r.method !== 'GET' || r.body) options.push(`CURLOPT_CUSTOMREQUEST => ${phpString(r.method)},`);
	const parts = data(r);
	const form = fields(r);
	const read = (path: string) => `file_get_contents(${phpString(path)})`;
	// libcurl sends an empty header when it ends in a semicolon, and drops its own when it ends in a colon.
	const headers = r.headers.map(([n, v]) => (v ? `${n}: ${v}` : `${n};`));
	if (parts && !header(r, 'content-type')) headers.push('Content-Type:');
	if (headers.length) options.push('CURLOPT_HTTPHEADER => [', ...indent(headers.map((h) => `${phpString(h)},`), '    '), '],');
	if (parts) options.push(`CURLOPT_POSTFIELDS => ${joined(parts, phpString, read, ' . ')},`);
	else if (form) {
		const names = form.map((f) => f.name);
		if (new Set(names).size < names.length) notes.push(uiLabel('PHP arrays can’t repeat a form field, so only the last of each name is sent. Give repeated fields names like files[0] and files[1].'));
		options.push('CURLOPT_POSTFIELDS => [');
		for (const f of form) {
			let value = f.inline ? read(f.file!) : phpString(f.text ?? '');
			if (f.file !== undefined && !f.inline) value = `new CURLFile(${[phpString(f.file), f.type ? phpString(f.type) : 'null', phpString(f.filename ?? '')].join(', ')})`;
			else if (f.filename !== undefined || f.type) {
				value = `new CURLStringFile(${value}, ${phpString(f.filename ?? '')}${f.type ? `, ${phpString(f.type)}` : ''})`;
				notes.push(uiLabel('CURLStringFile needs PHP 8.1 or later.'));
				if (f.filename === undefined) notes.push(namesBlob('PHP', f.name));
			}
			options.push(`    ${phpString(f.name)} => ${value},`);
		}
		options.push('],');
	}
	if (r.auth) options.push(`CURLOPT_USERPWD => ${phpString(`${r.auth.user}:${r.auth.password}`)},`);
	if (r.auth?.digest) options.push('CURLOPT_HTTPAUTH => CURLAUTH_DIGEST,');
	if (r.compressed) options.push(`CURLOPT_ENCODING => '',`);
	if (r.follow) options.push('CURLOPT_FOLLOWLOCATION => true,');
	if (r.follow && r.maxRedirects !== null) options.push(`CURLOPT_MAXREDIRS => ${r.maxRedirects},`);
	if (r.timeout) options.push(`CURLOPT_TIMEOUT_MS => ${Math.round(r.timeout * 1000)},`);
	if (r.connectTimeout) options.push(`CURLOPT_CONNECTTIMEOUT_MS => ${Math.round(r.connectTimeout * 1000)},`);
	if (r.proxy) options.push(`CURLOPT_PROXY => ${phpString(r.proxy)},`);
	if (r.insecure) options.push('CURLOPT_SSL_VERIFYPEER => false,', 'CURLOPT_SSL_VERIFYHOST => 0,');
	const code = [
		'<?php',
		'',
		`$curl = curl_init(${phpString(r.url)});`,
		'curl_setopt_array($curl, [',
		...indent(options, '    '),
		']);',
		'',
		'$response = curl_exec($curl);',
		'if ($response === false) {',
		'    throw new RuntimeException(curl_error($curl));',
		'}',
		'echo curl_getinfo($curl, CURLINFO_RESPONSE_CODE), PHP_EOL, $response, PHP_EOL;',
		''
	].join('\n');
	return { code, notes };
}

function go(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const imports = new Set(['fmt', 'io', 'log', 'net/http']);
	const lines: string[] = [];
	const fatal = ['if err != nil {', '\tlog.Fatal(err)', '}'];
	const parts = data(r);
	const form = fields(r);
	let body = 'nil';
	let contentType = '';
	if (parts) {
		body = 'body';
		const file = onlyFile(parts);
		const text = allText(parts);
		if (file !== null) {
			imports.add('os');
			lines.push(`body, err := os.Open(${goString(file)})`, ...fatal, 'defer body.Close()', '');
		} else if (text !== null) {
			imports.add('strings');
			lines.push(`body := strings.NewReader(${goString(text)})`);
		} else {
			imports.add('os').add('strings');
			let n = 0;
			const names = new Map<string, string>();
			for (const p of parts)
				if ('file' in p && !names.has(p.file)) {
					const name = `file${++n}`;
					names.set(p.file, name);
					lines.push(`${name}, err := os.ReadFile(${goString(p.file)})`, ...fatal);
				}
			lines.push(`body := strings.NewReader(${joined(parts, goString, (f) => `string(${names.get(f)!})`)})`);
		}
	} else if (form) {
		body = '&body';
		contentType = 'req.Header.Set("Content-Type", form.FormDataContentType())';
		imports.add('bytes').add('mime/multipart');
		lines.push('var body bytes.Buffer', 'form := multipart.NewWriter(&body)');
		form.forEach((f, i) => {
			if (f.file === undefined && f.filename === undefined && !f.type) {
				lines.push(`form.WriteField(${goString(f.name)}, ${goString(f.text ?? '')})`);
				return;
			}
			const source = `content${i + 1}`;
			if (f.file === undefined) lines.push(`${source} := []byte(${goString(f.text ?? '')})`);
			else {
				imports.add('os');
				lines.push(`${source}, err := os.ReadFile(${goString(f.file)})`, ...fatal);
			}
			if (f.inline && f.filename === undefined && !f.type) {
				lines.push(`form.WriteField(${goString(f.name)}, string(${source}))`);
				return;
			}
			imports.add('net/textproto');
			const quote = (s: string) => s.replace(/[\\"]/g, '\\$&').replace(/[\r\n]/g, ' ');
			const disposition = `form-data; name="${quote(f.name)}"${f.filename === undefined ? '' : `; filename="${quote(f.filename)}"`}`;
			lines.push(
				`part${i + 1}, err := form.CreatePart(textproto.MIMEHeader{`,
				`\t"Content-Disposition": {${goString(disposition)}},`,
				...(f.type || f.filename !== undefined ? [`\t"Content-Type": {${goString(f.type ?? 'application/octet-stream')}},`] : []),
				'})',
				...fatal,
				`part${i + 1}.Write(${source})`
			);
		});
		lines.push('form.Close()', '');
	}
	lines.push(`req, err := http.NewRequest(${goString(r.method)}, ${goString(r.url)}, ${body})`, ...fatal);
	for (const [name, value] of r.headers) lines.push(name.toLowerCase() === 'host' ? `req.Host = ${goString(value)}` : `req.Header.Set(${goString(name)}, ${goString(value)})`);
	if (contentType) lines.push(contentType);
	if (r.auth?.digest) notes.push(uiLabel('Digest sign-in was left out: this library only supports basic sign-in.'));
	else if (r.auth) lines.push(`req.SetBasicAuth(${goString(r.auth.user)}, ${goString(r.auth.password)})`);

	const client: string[] = [];
	if (r.timeout) {
		imports.add('time');
		client.push(`Timeout: ${Math.round(r.timeout * 1000)} * time.Millisecond,`);
	}
	const transport: string[] = [];
	if (r.insecure) {
		imports.add('crypto/tls');
		transport.push('TLSClientConfig: &tls.Config{InsecureSkipVerify: true},');
	}
	if (r.proxy) {
		imports.add('net/url');
		const proxy = /^[a-z][a-z\d+.-]*:\/\//i.test(r.proxy) ? r.proxy : `http://${r.proxy}`;
		lines.push(`proxy, err := url.Parse(${goString(proxy)})`, ...fatal);
		transport.push('Proxy: http.ProxyURL(proxy),');
	}
	if (transport.length) client.push('Transport: &http.Transport{', ...indent(transport, '\t'), '},');
	if (!r.follow) notes.push(redirects);
	else if (r.maxRedirects !== null) notes.push(cannot('--max-redirs'));
	if (r.connectTimeout) notes.push(cannot('--connect-timeout'));
	lines.push(
		'',
		...(client.length ? ['client := &http.Client{', ...indent(client, '\t'), '}'] : []),
		`resp, err := ${client.length ? 'client' : 'http.DefaultClient'}.Do(req)`,
		...fatal,
		'defer resp.Body.Close()',
		'',
		'text, err := io.ReadAll(resp.Body)',
		...fatal,
		'fmt.Println(resp.Status)',
		'fmt.Println(string(text))'
	);
	const code = ['package main', '', 'import (', ...[...imports].sort().map((name) => `\t"${name}"`), ')', '', 'func main() {', ...indent(lines, '\t'), '}', ''].join('\n');
	return { code, notes };
}

function java(r: CurlRequest): GeneratedCode {
	if (fields(r)) throw new ToolError('Java’s built-in client has no support for form uploads (-F). Choose another language.');
	const notes: UiMessage[] = [];
	const imports = new Set(['java.net.URI', 'java.net.http.HttpClient', 'java.net.http.HttpRequest', 'java.net.http.HttpResponse']);
	const client: string[] = [];
	const request: string[] = [];
	const blocked = r.headers.filter(([n, v]) => /^(?:host|expect)$/i.test(n) || !ascii(v)).map(([n]) => n);
	if (blocked.length) notes.push(phrase('Java doesn’t allow these headers, so they were left out: {headers}.', { headers: blocked.join(', ') }));
	for (const [name, value] of r.headers) if (!blocked.includes(name)) request.push(`.header(${javaString(name)}, ${javaString(value)})`);
	if (r.auth?.digest) notes.push(uiLabel('Digest sign-in was left out: this library only supports basic sign-in.'));
	else if (r.auth) {
		imports.add('java.nio.charset.StandardCharsets').add('java.util.Base64');
		request.push('.header("Authorization", "Basic " + Base64.getEncoder().encodeToString(', `    ${javaString(`${r.auth.user}:${r.auth.password}`)}.getBytes(StandardCharsets.UTF_8)))`);
	}
	if (r.timeout) request.push(`.timeout(Duration.ofMillis(${Math.round(r.timeout * 1000)}))`);
	if (r.connectTimeout) client.push(`.connectTimeout(Duration.ofMillis(${Math.round(r.connectTimeout * 1000)}))`);
	if (r.timeout || r.connectTimeout) imports.add('java.time.Duration');
	if (r.follow) client.push('.followRedirects(HttpClient.Redirect.NORMAL)');
	const parts = data(r);
	if (parts) {
		const file = onlyFile(parts);
		if (parts.some((p) => 'file' in p)) imports.add('java.nio.file.Path');
		if (file === null && parts.some((p) => 'file' in p)) imports.add('java.nio.file.Files');
		const publisher = file === null
			? `ofString(${joined(parts, javaString, (f) => `Files.readString(Path.of(${javaString(f)}))`)})`
			: `ofFile(Path.of(${javaString(file)}))`;
		request.push(`.method(${javaString(r.method)}, HttpRequest.BodyPublishers.${publisher})`);
	} else if (r.method !== 'GET') request.push(`.method(${javaString(r.method)}, HttpRequest.BodyPublishers.noBody())`);
	if (r.follow && r.maxRedirects !== null) notes.push(cannot('--max-redirs'));
	if (r.insecure) notes.push(noInsecure);
	if (r.proxy) notes.push(cannot('--proxy'));
	if (r.compressed) notes.push(uiLabel('Java doesn’t unpack compressed responses, so this code doesn’t ask for one.'));
	const code = [
		...[...imports].sort().map((name) => `import ${name};`),
		'',
		'public class Main {',
		'    public static void main(String[] args) throws Exception {',
		...(client.length
			? ['        HttpClient client = HttpClient.newBuilder()', ...indent(client, '            '), '            .build();']
			: ['        HttpClient client = HttpClient.newHttpClient();']),
		`        HttpRequest request = HttpRequest.newBuilder(URI.create(${javaString(strictUrl(r.url))}))`,
		...indent(request, '            '),
		'            .build();',
		'',
		'        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
		'        System.out.println(response.statusCode());',
		'        System.out.println(response.body());',
		'    }',
		'}',
		''
	].join('\n');
	return { code, notes };
}

function csharp(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const using = new Set(['System.Net.Http']);
	const lines: string[] = [];
	const handler: string[] = [];
	if (r.insecure) handler.push('ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,');
	if (r.compressed) {
		using.add('System.Net');
		handler.push('AutomaticDecompression = DecompressionMethods.All,');
	}
	if (r.proxy) {
		using.add('System.Net');
		handler.push(`Proxy = new WebProxy(${csString(r.proxy)}),`);
	}
	if (!r.follow) notes.push(redirects);
	else if (r.maxRedirects) handler.push(`MaxAutomaticRedirections = ${r.maxRedirects},`);
	if (r.auth?.digest) {
		using.add('System.Net');
		handler.push(`Credentials = new NetworkCredential(${csString(r.auth.user)}, ${csString(r.auth.password)}),`);
	}
	if (handler.length) lines.push('using var handler = new HttpClientHandler', '{', ...indent(handler, '    '), '};');
	lines.push(`using var client = new HttpClient(${handler.length ? 'handler' : ''});`);
	if (r.timeout) lines.push(`client.Timeout = TimeSpan.FromMilliseconds(${Math.round(r.timeout * 1000)});`);
	if (r.connectTimeout) notes.push(cannot('--connect-timeout'));
	lines.push(`using var request = new HttpRequestMessage(new HttpMethod(${csString(r.method)}), ${csString(r.url)});`);
	const content = r.headers.filter(([n, v]) => /^(?:content-(?!length).+|allow|expires|last-modified)$/i.test(n) && ascii(v));
	for (const [name, value] of r.headers) {
		if (!ascii(value)) notes.push(cannot(`-H ${name}`));
		else if (!content.some(([n]) => n === name)) lines.push(`request.Headers.TryAddWithoutValidation(${csString(name)}, ${csString(value)});`);
	}
	if (r.auth && !r.auth.digest) {
		using.add('System.Net.Http.Headers').add('System.Text');
		lines.push(
			'request.Headers.Authorization = new AuthenticationHeaderValue("Basic",',
			`    Convert.ToBase64String(Encoding.UTF8.GetBytes(${csString(`${r.auth.user}:${r.auth.password}`)})));`
		);
	}
	const parts = data(r);
	const form = fields(r);
	if (parts) {
		const file = onlyFile(parts);
		if (file === null) using.add('System.Text');
		lines.push(
			file === null
				? `request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(${joined(parts, csString, (f) => `File.ReadAllText(${csString(f)})`)}));`
				: `request.Content = new ByteArrayContent(File.ReadAllBytes(${csString(file)}));`
		);
		for (const [name, value] of content) lines.push(`request.Content.Headers.TryAddWithoutValidation(${csString(name)}, ${csString(value)});`);
	} else if (form) {
		lines.push('var form = new MultipartFormDataContent();');
		form.forEach((f, i) => {
			const file = f.file !== undefined && !f.inline;
			const source = file ? `new ByteArrayContent(File.ReadAllBytes(${csString(f.file!)}))` : `new StringContent(${f.inline ? `File.ReadAllText(${csString(f.file!)})` : csString(f.text ?? '')})`;
			const name = `part${i + 1}`;
			lines.push(`var ${name} = ${source};`);
			if (!f.type) lines.push(...(file ? [] : [`${name}.Headers.ContentType = null;`]));
			else {
				using.add('System.Net.Http.Headers');
				lines.push(`${name}.Headers.ContentType = MediaTypeHeaderValue.Parse(${csString(f.type)});`);
			}
			// HttpClient leaves names without quotes, which some servers can't read.
			lines.push(`form.Add(${name}, ${csString(`"${f.name}"`)}${f.filename === undefined ? '' : `, ${csString(f.filename)}`});`);
		});
		lines.push('request.Content = form;');
	} else if (content.length) notes.push(phrase('C# only allows these headers with a body, so they were left out: {headers}.', { headers: content.map(([n]) => n).join(', ') }));
	const code = [
		...[...using].sort().map((name) => `using ${name};`),
		'',
		...lines,
		'',
		'using var response = await client.SendAsync(request);',
		'Console.WriteLine((int)response.StatusCode);',
		'Console.WriteLine(await response.Content.ReadAsStringAsync());',
		''
	].join('\n');
	return { code, notes };
}

function ruby(r: CurlRequest): GeneratedCode {
	const notes: UiMessage[] = [];
	const standard: Record<string, string> = { GET: 'Get', POST: 'Post', PUT: 'Put', PATCH: 'Patch', DELETE: 'Delete', HEAD: 'Head', OPTIONS: 'Options' };
	const name = standard[r.method];
	const lines = [
		`uri = URI(${rubyString(strictUrl(r.url))})`,
		name ? `request = Net::HTTP::${name}.new(uri)` : `request = Net::HTTPGenericRequest.new(${rubyString(r.method)}, true, true, uri)`
	];
	for (const [n, v] of r.headers) lines.push(`request[${rubyString(n)}] = ${rubyString(v)}`);
	if (r.auth?.digest) notes.push(uiLabel('Digest sign-in was left out: this library only supports basic sign-in.'));
	else if (r.auth) lines.push(`request.basic_auth(${rubyString(r.auth.user)}, ${rubyString(r.auth.password)})`);
	const parts = data(r);
	const form = fields(r);
	if (parts) {
		const file = onlyFile(parts);
		lines.push(`request.body = ${file === null ? joined(parts, rubyString, (f) => `File.read(${rubyString(f)})`) : `File.binread(${rubyString(file)})`}`);
	} else if (form) {
		lines.push('request.set_form([');
		for (const f of form) {
			// Ruby only writes a type next to a file name.
			const named = f.filename !== undefined;
			if (f.type && !named) notes.push(phrase('-F {name}: “{attribute}” was left out.', { name: f.name, attribute: `type=${f.type}` }));
			const options = named ? [`filename: ${rubyString(f.filename!)}`, ...(f.type ? [`content_type: ${rubyString(f.type)}`] : [])] : [];
			const value = f.file === undefined ? rubyString(f.text ?? '') : f.inline ? `File.read(${rubyString(f.file)})` : `File.open(${rubyString(f.file)}, 'rb')`;
			lines.push(`  [${rubyString(f.name)}, ${value}${options.length ? `, { ${options.join(', ')} }` : ''}],`);
		}
		lines.push(`], 'multipart/form-data')`);
	}
	if (!header(r, 'content-type') && !form && (parts || !/^(?:GET|HEAD|DELETE|OPTIONS)$/.test(r.method)))
		notes.push(uiLabel('Ruby adds “Content-Type: application/x-www-form-urlencoded” when none is set.'));
	const settings = [`use_ssl: uri.scheme == 'https'`];
	if (r.insecure) settings.push('verify_mode: OpenSSL::SSL::VERIFY_NONE');
	if (r.timeout) {
		settings.push(`read_timeout: ${r.timeout}`);
		notes.push(uiLabel('read_timeout limits each wait for data in Ruby, not the whole request.'));
	}
	if (r.connectTimeout) settings.push(`open_timeout: ${r.connectTimeout}`);
	if (r.follow) notes.push(uiLabel('-L was left out: Net::HTTP doesn’t follow redirects by itself.'));
	if (r.proxy) notes.push(cannot('--proxy'));
	const code = [
		`require 'net/http'`,
		...(r.insecure ? [`require 'openssl'`] : []),
		`require 'uri'`,
		'',
		...lines,
		'',
		`response = Net::HTTP.start(uri.hostname, uri.port, ${settings.join(', ')}) do |http|`,
		'  http.request(request)',
		'end',
		'',
		'puts response.code',
		'puts response.body',
		''
	].join('\n');
	return { code, notes };
}

const GENERATORS: Record<string, (r: CurlRequest) => GeneratedCode> = { javascript, python, php, go, java, csharp, ruby };

export function generateCode(request: CurlRequest, language: string): GeneratedCode {
	const make = Object.hasOwn(GENERATORS, language) ? GENERATORS[language]! : undefined;
	if (!make) throw new ToolError('Choose an option from the list.');
	const { code, notes } = make(request);
	return { code, notes: [...request.notes, ...notes] };
}

// ── Secrets ───────────────────────────────────────────────────────

export interface FoundSecret {
	kind: SecretKind;
	/** Where it is, never what it is. */
	where: UiMessage;
}

const PLACEHOLDER: Record<SecretKind, string> = {
	token: 'YOUR_TOKEN', cookie: 'YOUR_COOKIE', password: 'YOUR_PASSWORD', key: 'YOUR_API_KEY', signature: 'YOUR_SIGNATURE', session: 'YOUR_SESSION', code: 'YOUR_CODE'
};
/** A shell variable or an existing placeholder isn't a secret yet. */
const filledIn = (value: string) => !!value && !/^(?:\$\{?\w+\}?|%\w+%|\{\{?\w+\}?\}|<[^>]*>|\[[^\]]*\]|YOUR[_ -].*|x{3,}|\*{3,}|\.{3,}|…)$/i.test(value.trim());

function decoded(text: string): string {
	try {
		return decodeURIComponent(text.replace(/\+/g, ' '));
	} catch {
		return text;
	}
}

/**
 * A JSON string, and the text or long number it names if it's a property, also as {"password": {"value": "…"}}. Every
 * string is read whole, even one that never ends, so its inside is never searched again: that would freeze the page on a
 * large body.
 */
const JSON_STRING = /"((?:[^"\\]|\\[\s\S])*)(?:"(?:(\s*:\s*(?:\{\s*"value"\s*:\s*)?)("(?:[^"\\]|\\[\s\S])*"|\d{4,30}(?=\s*[,}\]])))?|\\?$)/g;

const JSON_START = /^\s*(?:\{\s*["}]|\[\s*["[{\]\d-])/;
/** What else isn't an address or a form: a GraphQL query, XML, or settings that start with [database]. */
const CODE = /^\s*(?:[[{<]|(?:query|mutation|subscription|fragment)\b(?!=))/;
/** A picture in base64 can start with a slash too, but it's longer. */
const ADDRESS = /^(?:https?:\/\/\S*|\/\S{0,2000})$/i;
/** user:password in an address of any kind, such as mongodb+srv://user:password@host. */
const USERINFO = /(?<=(?<![\w+.-])[a-z][a-z\d+.-]{1,20}:\/\/)[^\s"'<>/?#]+(?=@)/gi;

/** Settings can each have a line of their own, so a value ends before the next. The end of a key in base64 can look like a name too. */
function bySetting(text: string, change: (part: string) => string): string {
	let out = '';
	let from = 0;
	for (const { 0: end, 1: name, index } of text.matchAll(/\r?\n(?=([A-Za-z_][\w.-]{0,60})[ \t]{0,9}=(?!=))/g)) {
		if (randomness(name!)) continue;
		out += change(text.slice(from, index)) + end;
		from = index + end.length;
	}
	return out + change(text.slice(from));
}

/** Report each secret, and return the request with every one replaced by a placeholder. */
export function hideSecrets(request: CurlRequest): { found: FoundSecret[]; hidden: CurlRequest } {
	const found: FoundSecret[] = [];
	const add = (kind: SecretKind, where: UiMessage) => {
		found.push({ kind, where });
		return PLACEHOLDER[kind];
	};
	const formats = (text: string, where: UiMessage) => scrubFormats(text, (kind, match) => {
		const scheme = /^(?:Bearer|Basic|Token|Digest)\s+/i.exec(match)?.[0] ?? '';
		return filledIn(match.slice(scheme.length)) ? scheme + add(kind, where) : match;
	});
	/** Says where a secret with this name is, or one without a name of its own, such as a code in the path. */
	type Where = (name?: string) => UiMessage;
	const inBody: Where = (name) => (name ? phrase('“{name}” in the body', { name }) : uiLabel('The body'));
	const inAddress: Where = (name) => (name ? phrase('“{name}” in the address', { name }) : uiLabel('The address'));
	/**
	 * The placeholder for a value whose name says that it's secret, or null. Some names are ordinary words more often, so there
	 * the value has to look like a code too: `proof` is how much of it must look random.
	 */
	const named = (name: string, value: string, where: Where, proof = secretName(name) ? 0 : 12): string | null => {
		// Only the name says which kind it is. Requests are full of IDs that look random and aren't secret.
		const kind = secretField(name, '{');
		return kind && filledIn(value) && (!proof || randomness(value, proof < 12) >= proof) ? add(kind, where(name)) : null;
	};
	const json = (text: string, where: Where): string => {
		const clean = text.replace(JSON_STRING, (whole, name: string, colon?: string, raw = `"${name}"`) => {
			let value: string;
			try {
				value = String(JSON.parse(raw));
			} catch {
				return whole;
			}
			const other = (colon ? named(plainName(name), value, where) : null) ?? nested(value, where);
			return other === null ? whole : (colon ? `"${name}"${colon}` : '') + JSON.stringify(other);
		});
		// Then the names that aren't right before their value: {"name": "password", "value": "…"} and "tokens": ["…"].
		return replaceQuoted(replaceEntries(clean, (name, value) => named(name, value, where)), (name, value, inside) => (inside ? named(name, value, where, 12) : null));
	};
	/** Any other text: a GraphQL query, XML, settings or a note. */
	const prose = (text: string, where: Where): string => {
		const password = (name: string) => secretName(name) === 'password';
		let out = replaceQuoted(text, (name, value, inside) => named(name, value, where, inside ? 12 : password(name) ? 0 : 6));
		if (out.includes('<')) out = replaceElements(replaceTags(out, (name, value) => named(name, value, where)), field(where));
		// In code, which has lines that end with a bracket, "password: String" is a type. In a note, "Session: Welcome" is a title.
		if (!/[{(][ \t]*\r?\n/.test(out)) out = replaceLines(out, (name, value) => named(name, value, where, password(name) && !/\s/.test(value) ? 0 : 6));
		return out.replace(USERINFO, (pair) => userinfo(pair, where()));
	};
	/** A value without the secrets inside it. Null if there's nothing to change. */
	const nested = (value: string, where: Where): string | null => {
		const clean = JSON_START.test(value) ? json(value, where) : ADDRESS.test(value) ? address(value, where) : prose(value, where);
		return clean === value ? null : clean;
	};
	const field = (where: Where) => (name: string, value: string) => named(name, value, where) ?? nested(value, where);
	/** Many services take their key as the user's name, with any password or none. */
	const signIn = (user: string, password: string, where: UiMessage) => ({
		user: secretFormat(user) || randomness(user, !password) >= (password ? 12 : 6) ? add('key', where) : user,
		password: filledIn(password) ? add('password', where) : password
	});
	/** The same in an address, before the @. */
	const userinfo = (text: string, where: UiMessage) => {
		const [, name = '', colon = '', rest = ''] = /^([^:]*)(:?)([\s\S]*)$/.exec(text)!;
		const { user, password } = signIn(name, rest, where);
		return user + colon + password;
	};
	/** An address or a form body with every other character left alone. */
	const address = (text: string, where: Where): string => {
		const rules: AddressRules = {
			hide: (kind, name, value) => {
				if (name.endsWith('@')) return userinfo(value, where());
				// A very long value is an upload, unless its name says otherwise.
				return filledIn(decoded(value)) && (value.length < 5000 || secretName(name)) ? add(kind, where(/^\/|\/$/.test(name) ? undefined : name)) : null;
			},
			inside: (value, depth) => {
				// Spaces are still written as + here, also between a name and a quote.
				const spaced = value.replace(/:\+(?=["'])/g, ': ');
				const clean = JSON_START.test(spaced) ? json(spaced, where) : CODE.test(spaced) ? prose(spaced, where) : cleanAddress(spaced, rules, depth);
				return clean === spaced ? value : clean;
			}
		};
		return cleanAddress(text, rules);
	};
	const body = (text: string) => {
		if (text.startsWith('--')) return formats(replaceParts(text, field(inBody)), inBody());
		const form = !CODE.test(text) && /(?:^|[&;\s])[^&;\s=]{1,200}=[^=]/.test(text);
		const clean = form ? bySetting(text, (part) => address(part, inBody)) : text;
		// Settings can have a = as well, for example in a link.
		return formats(form && !text.includes('\n') ? clean : (nested(clean, inBody) ?? clean), inBody());
	};

	/** What only a shell can fill in isn't needed whole to see what goes there. */
	const shorter = <T>(value: T): T => (request.commands.length ? (JSON.parse(JSON.stringify(value), (_, part: unknown) => (typeof part === 'string' ? request.commands.reduce((text, command) => text.replaceAll(command, () => brief(command)), part) : part)) as T) : value);

	const url = formats(address(request.url, inAddress), inAddress());
	const headers = request.headers.map(([name, value]): [string, string] => {
		const where = phrase('The {name} header', { name });
		const kind = secretName(name);
		if (!kind) {
			const ordinary = isPlainHeader(name.toLowerCase()) || ADDRESS.test(value);
			const clean = nested(value, () => where) ?? value;
			return [name, formats(ordinary ? clean : cleanItems(clean, (secret, text) => (filledIn(text) ? add(secret, where) : null)), where)];
		}
		const scheme = /^(?:Bearer|Basic|Token|Digest|ApiKey|Negotiate|NTLM)\s+/i.exec(value)?.[0] ?? '';
		return filledIn(value.slice(scheme.length)) ? [name, scheme + add(kind, where)] : [name, value];
	});
	const auth = request.auth && { ...request.auth, ...signIn(request.auth.user, request.auth.password, uiLabel('The -u sign-in')) };
	const proxy = request.proxy?.replace(/^([a-z][\w+.-]*:\/\/)?([^/]+)(?=@)/i, (_, scheme = '', pair: string) => `${scheme}${userinfo(pair, uiLabel('The proxy sign-in'))}`) ?? null;
	const hiddenBody = request.body?.kind === 'data'
		? { ...request.body, parts: hideParts(request.body.parts, body) }
		: request.body?.kind === 'form'
			? { ...request.body, fields: request.body.fields.map((f): FormField => (f.text === undefined ? f : { ...f, text: formats(field(inBody)(f.name, f.text) ?? f.text, inBody()) })) }
			: null;
	return { found, hidden: { ...request, commands: [], ...shorter({ url, headers, auth, proxy, body: hiddenBody }) } };
}

/** Look at joined text, so a name in one -d and its value in another still match. */
function hideParts(parts: BodyPart[], hide: (text: string) => string): BodyPart[] {
	return merged(parts).map((p) => ('text' in p ? { text: hide(p.text) } : p));
}

export const secretSummary = (found: FoundSecret[]) => {
	const seen = new Set<string>();
	return found
		.map(({ kind, where }) => ({ label: SECRET_LABELS[kind], where }))
		.filter(({ label, where }) => {
			const key = label + JSON.stringify(where);
			return !seen.has(key) && !!seen.add(key);
		});
};
