/** Reads a cURL command as a shell and curl would, without running either. The result describes one HTTP request. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';

export const CURL_LIMIT = 200_000;

export type BodyPart = { text: string } | { file: string };

export interface FormField {
	name: string;
	text?: string;
	file?: string;
	/** Send the file's contents as the value instead of attaching it (curl's `<`). */
	inline?: boolean;
	filename?: string;
	type?: string;
}

export type CurlBody = { kind: 'data'; parts: BodyPart[]; binary: boolean } | { kind: 'form'; fields: FormField[] };

export interface CurlRequest {
	method: string;
	url: string;
	headers: [name: string, value: string][];
	body: CurlBody | null;
	auth: { user: string; password: string; digest: boolean } | null;
	/** Seconds. */
	timeout: number | null;
	connectTimeout: number | null;
	follow: boolean;
	maxRedirects: number | null;
	insecure: boolean;
	proxy: string | null;
	/** curl would ask for and unpack a compressed response. */
	compressed: boolean;
	/** What the code can't do, or does differently. */
	notes: UiMessage[];
}

// ── Shell words ───────────────────────────────────────────────────

interface Shell {
	words: string[];
	/** Text only a shell could fill in, like $TOKEN. */
	unknown: string[];
	/** Words that should end lines of text, but never come. */
	endless: Set<string>;
	notes: UiMessage[];
}
const newShell = (): Shell => ({ words: [], unknown: [], endless: new Set(), notes: [] });

const isCurl = (word: string) => /(?:^|[\\/])curl(?:\.exe)?$/i.test(word);
const unclosed = (quote: string) => new ToolError(phrase('A {quote} quote is never closed. Copy the whole command and try again.', { quote }));

const ANSI: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

/** Bytes from \x and octal escapes. Shells mean UTF-8; Firefox writes é as the single byte \xe9. */
function fromBytes(bytes: number[]): string {
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(bytes));
	} catch {
		return String.fromCharCode(...bytes);
	}
}

/** The inside of $'…', which browsers use for text with line breaks, quotes or non-ASCII letters. */
function ansiString(s: string, i: number): [string, number] {
	let out = '';
	let bytes: number[] = [];
	const flush = () => {
		if (bytes.length) out += fromBytes(bytes);
		bytes = [];
	};
	while (i < s.length && s[i] !== "'") {
		const rest = s[i] === '\\' ? s.slice(i + 1, i + 12) : '';
		const byte = /^(?:x([\da-fA-F]{1,2})|([0-7]{1,3}))/.exec(rest);
		if (byte) {
			bytes.push(byte[1] ? parseInt(byte[1], 16) : parseInt(byte[2]!, 8) & 0xff);
			i += 1 + byte[0].length;
			continue;
		}
		flush();
		const point = /^(?:u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8}))/.exec(rest);
		if (point) {
			const code = parseInt(point[1] ?? point[2]!, 16);
			if (code > 0x10ffff) throw new ToolError('This command has an impossible character code. Copy it again.');
			out += String.fromCodePoint(code);
			i += 1 + point[0].length;
		} else if (rest) {
			out += ANSI[rest[0]!] ?? (/["'\\?]/.test(rest[0]!) ? rest[0] : `\\${rest[0]}`);
			i += 2;
		} else out += s[i++];
	}
	flush();
	if (i >= s.length) throw unclosed("'");
	return [out, i + 1];
}

/** $NAME, ${…}, $(…) or `…` at `i`, as it's written. PowerShell also has $env:NAME, and GitHub ${{ … }}. */
function expansion(s: string, i: number): string | null {
	if (s[i] === '`') {
		const end = s.indexOf('`', i + 1);
		return end < 0 ? null : s.slice(i, end + 1);
	}
	// Commands inside a command are short. Without a limit, many that never end would take minutes.
	const near = s.slice(i, i + (/[({]/.test(s[i + 1] ?? '') ? 2000 : 200));
	const simple = /^\$(?:(?:env:)?[a-z_]\w*|\{\{[^}]*\}\}|\{[^}]*\})/i.exec(near);
	if (simple) return simple[0];
	if (near[1] !== '(' || !near.includes(')')) return null;
	const end = (quotes: boolean) => {
		let depth = 0;
		for (let j = 1; j < near.length; j++) {
			const c = near[j];
			if (quotes && c === '\\') j++;
			else if (quotes && (c === '"' || c === "'")) {
				while (++j < near.length && near[j] !== c) if (c === '"' && near[j] === '\\') j++;
			} else if (c === '(') depth++;
			else if (c === ')' && !--depth) return near.slice(0, j + 1);
		}
		return null;
	};
	// A bracket in quotes is only text. PowerShell has other quotes, so without an end every bracket counts.
	return end(true) ?? end(false);
}

/** Commands that get no secret themselves, such as $(date +%s), $(cat token.txt), $(< token.txt) and $((1 + 2)). */
const HARMLESS = /^\s*(?:(?:basename|cat|date|dirname|hostname|pwd|uuidgen|whoami)(?![\w./~-])[^|;&<>$`\n()]*|<[^|;&<>$`\n()]*|\([\w\s+*/%-]*\))$/;
/**
 * Without what another command inside this one gets, or what stands in for an empty variable. A password can be in there:
 * $(login --as asha:…), ${KEY:-…}. Nobody needs it to see what goes in this place.
 */
function brief(text: string): string {
	const [, open, inside = '', close] = /^(\$[({]|`)([\s\S]*)([)}`])$/.exec(text) ?? [];
	if (!open || HARMLESS.test(inside)) return text;
	if (inside.startsWith('{')) {
		const name = /^\{\s*[\w.[\]-]*/.exec(inside)![0];
		return inside.slice(name.length).trim() === '}' ? text : `\${${name} ... }}`;
	}
	if (open === '${') return `\${${/^(?:env:)?[\w!#@*?]+(?:\[[^\]]*\])?/i.exec(inside)?.[0] ?? '...'}}`;
	const [all, command = ''] = /^\s*([\w./~-]*)\s*/.exec(inside)!;
	return all === inside ? text : `${open}${command}${command && ' '}...${close}`;
}

/** Whether a text is nothing but one variable or command, without anything that could be secret. */
export const isPlace = (text: string) => /^[$`]/.test(text) && expansion(text, 0) === text && brief(text) === text;

/** The lines that scripts give to a command, often as JSON: $(cat <<EOF … EOF). They're the text itself, not a place for it. */
function hereText(s: string, i: number, shell: Shell): [string, number] | null {
	const start = /^\$\(\s*cat\s*<<(-?)\s*(["']?)(\w{1,60})\2[ \t]*\n/.exec(s.slice(i, i + 100));
	if (!start || shell.endless.has(start[3]!)) return null;
	const [head, tabs, quote, word] = start;
	const end = new RegExp(`\\n${tabs ? '\\t*' : ''}${word}\\s*\\)`, 'g');
	end.lastIndex = i + head.length - 1;
	const close = end.exec(s);
	if (!close) {
		shell.endless.add(word!);
		return null;
	}
	let lines = s.slice(i + head.length, close.index);
	if (tabs) lines = lines.replace(/^\t+/gm, '');
	let out = '';
	// A word in quotes says that nothing gets filled in.
	for (let j = 0; j < lines.length; ) {
		const next = lines[j + 1] ?? '';
		if (!quote && lines[j] === '\\' && /[$`\\\n]/.test(next)) {
			out += next.trim();
			j += 2;
			continue;
		}
		const [part, after] = (!quote && filled(lines, j, shell, false)) || [lines[j], j + 1];
		out += part;
		j = after;
	}
	let length = out.length;
	while (out[length - 1] === '\n') length--;
	return [out.slice(0, length), end.lastIndex];
}

/** What a shell would fill in at `i`, in short, and where it ends. */
function filled(s: string, i: number, shell: Shell, lines = true): [string, number] | null {
	if (s[i] !== '$' && s[i] !== '`') return null;
	const here = lines && hereText(s, i, shell);
	if (here) return here;
	const text = expansion(s, i);
	if (!text) return null;
	const short = brief(text);
	shell.unknown.push(short);
	return [short, i + text.length];
}

/** The inside of "…" in PowerShell, or of @"…"@, which ends differently. A backtick escapes, and two quotes are one. */
function expandable(s: string, i: number, end: string, shell: Shell): [string, number] {
	let out = '';
	while (i < s.length) {
		const c = s[i]!;
		const next = s[i + 1];
		if (end === '"' && c === '"' && next === '"') {
			out += '"';
			i += 2;
		} else if (s.startsWith(end, i)) return [out, i + end.length];
		else if (c === '`' && next) {
			out += ANSI[next] ?? next;
			i += 2;
		} else {
			const [part, after] = (c === '$' && filled(s, i, shell)) || [c, i + 1];
			out += part;
			i = after;
		}
	}
	throw unclosed('"');
}

/** A Windows prompt that was copied along: PS C:\Users\asha> or C:\Users\asha> */
const PROMPT = /^(?:(PS )[^\n>]*|[a-z]:\\[^\n>]*)>\s*(?=(?:&\s)?\S*curl)/i;

/**
 * Which shell a command was written for, from signs that only one of them has. They count in the curl command itself and
 * outside quotes, because JSON and sed scripts can contain anything. Simple commands mean the same in all of them.
 */
function shellOf(text: string): 'bash' | 'cmd' | 'powershell' {
	const prompt = PROMPT.exec(text);
	if (prompt) return prompt[1] ? 'powershell' : 'cmd';
	// Each quoted text becomes just its quote. An odd ` in it, which Bash can't read, and a \" are kept in front.
	const outside = text.replace(/\\[^\n]|\$'(?:\\[\s\S]|[^'\\])*'|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, (part) => {
		if (part[0] !== '"') return part[0] === '\\' ? 'x' : part.slice(0, part[0] === '$' ? 2 : 1);
		const ticks = part.replace(/\\[\s\S]/g, '').split('`').length - 1;
		return `${ticks % 2 ? '`' : ''}${part.includes('\\"') ? '\\' : ''}"`;
	});
	const command = /(?:^|[\s\\/>(&;|])curl(?:\.exe)?\s(?:\^[|;]|[^|;])*/i.exec(outside)?.[0] ?? '';
	if (/\s\^[`\\]*"|\^[ \t]*(?:\n|$)|\^[&|<>]/.test(command)) return 'cmd';
	if (/\\\n|\$'/.test(command)) return 'bash';
	if (/\s`[ \t]*(?:\n|$)|`\\?"/.test(command) || /\$env:\w/i.test(text)) return 'powershell';
	if (!/curl\.exe\s/i.test(command)) return 'bash';
	// Windows' command prompt has no single quotes, and PowerShell doesn't escape with a backslash.
	return !/\\"/.test(command) ? 'powershell' : /\s'/.test(command) ? 'bash' : 'cmd';
}

/** Splits a command as Bash does or, with other escapes and quotes, PowerShell. */
function shellWords(s: string, powershell: boolean): Shell {
	const shell = newShell();
	let word: string | null = null;
	const end = () => {
		if (word !== null) shell.words.push(word);
		word = null;
	};
	const only = () => shell.notes.push(uiLabel('Only the first command was converted.'));
	/** Skip commands before curl, like cd or export. */
	const before = () => {
		if (shell.words.some(isCurl)) return false;
		shell.words = [];
		return true;
	};
	let i = 0;
	while (i < s.length) {
		const c = s[i]!;
		const next = s[i + 1];
		// A continued line, also with stray spaces after the backslash or a PowerShell backtick, or with nothing after it.
		const continued = (powershell ? /^`[ \t]*(?:\n|$)/ : /^[\\`][ \t]*(?:\n|$)/).exec(s.slice(i, i + 40));
		// Lines between @' and '@, or their double-quoted kind.
		const lines: RegExpExecArray | null = powershell && word === null ? /^@(['"])[ \t]*\n/.exec(s.slice(i, i + 40)) : null;
		if (continued) {
			i += continued[0].length;
		} else if (lines) {
			const start: number = i + lines[0].length - 1;
			const close = s.indexOf(`\n'@`, start);
			if (lines[1] === '"') [word, i] = expandable(s, start, `\n"@`, shell);
			else if (close < 0) throw unclosed("'");
			else [word, i] = [s.slice(start, close), close + 3];
			word = word.slice(1);
		} else if (c === '\n') {
			end();
			const rest = s.slice(i).trimStart();
			// People paste commands that lost their backslashes. A line of options still belongs to the command.
			if (!before() && rest && !/^(?:-|["'$]|https?:)/.test(rest)) {
				if (!rest.startsWith('#')) only();
				break;
			}
			i = s.length - rest.length;
		} else if (/\s/.test(c)) {
			end();
			i++;
		} else if (c === (powershell ? '`' : '\\')) {
			word = (word ?? '') + (next ?? '');
			i += 2;
		} else if (c === "'") {
			let close = s.indexOf("'", i + 1);
			while (powershell && close >= 0 && s[close + 1] === "'") close = s.indexOf("'", close + 2);
			if (close < 0) throw unclosed("'");
			const inside = s.slice(i + 1, close);
			word = (word ?? '') + (powershell ? inside.replace(/''/g, "'") : inside);
			i = close + 1;
		} else if (powershell && c === '"') {
			const [text, after] = expandable(s, i + 1, '"', shell);
			word = (word ?? '') + text;
			i = after;
		} else if (!powershell && c === '$' && next === "'") {
			const [text, after] = ansiString(s, i + 2);
			word = (word ?? '') + text;
			i = after;
		} else if (c === '"' || (c === '$' && next === '"')) {
			i += c === '$' ? 2 : 1;
			word ??= '';
			for (;;) {
				const q = s[i];
				if (q === undefined) throw unclosed('"');
				if (q === '"') break;
				if (q === '\\' && /^\\(?:\r?\n)/.test(s.slice(i, i + 3))) i += s[i + 1] === '\r' ? 3 : 2;
				else if (q === '\\' && /["$`\\]/.test(s[i + 1] ?? '')) {
					word += s[i + 1];
					i += 2;
				} else {
					const [part, after] = filled(s, i, shell) ?? [q, i + 1];
					word += part;
					i = after;
				}
			}
			i++;
		} else if (c === '$' || c === '`') {
			const [part, after] = filled(s, i, shell) ?? [c, i + 1];
			word = (word ?? '') + part;
			i = after;
		} else if (c === '#' && word === null) {
			const line = s.indexOf('\n', i);
			i = line < 0 ? s.length : line;
		} else if (c === '>' || c === '<') {
			// 2>/dev/null: the 2 is part of the redirection, not an address.
			if (word !== null && !/^[\d&]$/.test(word)) end();
			word = null;
			const target = /^[<>]{1,3}[&|]?\s*(?:"[^"]*"|'[^']*'|[^\s;|&]*)/.exec(s.slice(i))!;
			if (c === '>' && !/\/dev\/null|\$null|&\s*\d/.test(target[0])) shell.notes.push(uiLabel('The code prints the response instead of saving it to a file.'));
			i += target[0].length;
		} else if (c === '&' && word !== null && /^https?:|\?/i.test(word) && next && !/[\s&]/.test(next)) {
			shell.notes.push(uiLabel('The address isn’t in quotes, so a shell would stop at the first &. The code uses the whole address.'));
			word += c;
			i++;
		} else if (/[|;&()]/.test(c)) {
			end();
			if (before()) {
				i++;
				continue;
			}
			if (c === '|' && next !== '|') shell.notes.push(uiLabel('The code prints the response. The command after | was left out.'));
			else if (s.slice(i).replace(/^[;&|()\s]+/, '')) only();
			break;
		} else {
			word = (word ?? '') + c;
			i++;
		}
	}
	end();
	// Before version 7.3, PowerShell lost the quotes inside a value unless each one had a backslash.
	if (powershell) shell.words = shell.words.map((w) => (/(?<!\\)"/.test(w) ? w : w.replace(/(\\+)("?)/g, (all, slashes: string, quote: string) => (quote ? `${'\\'.repeat((slashes.length - 1) / 2)}"` : all))));
	return shell;
}

/**
 * "Copy as cURL (cmd)" is read twice: Windows' command prompt removes carets, then the program splits what is
 * left on quotes and backslashes.
 */
function cmdWords(s: string): Shell {
	const shell = newShell();
	let line = '';
	let quoted = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i]!;
		if (c === '^' && !quoted) {
			// A caret and a line break continue the line; a second line break is then a real one.
			const br = /^\r?\n/.exec(s.slice(i + 1, i + 3));
			if (br) {
				i += br[0].length;
				const second = /^\r?\n/.exec(s.slice(i + 1, i + 3));
				if (second) {
					line += '\n';
					i += second[0].length;
				}
			} else if (i + 1 < s.length) line += s[++i];
			continue;
		}
		if (c === '"') quoted = !quoted;
		if (!quoted && /[|&<>]/.test(c)) {
			if (c === '|') shell.notes.push(uiLabel('The code prints the response. The command after | was left out.'));
			else if (c === '>') shell.notes.push(uiLabel('The code prints the response instead of saving it to a file.'));
			else shell.notes.push(uiLabel('Only the first command was converted.'));
			break;
		}
		if (c === '\n' && !quoted) {
			if (s.slice(i).trim()) shell.notes.push(uiLabel('Only the first command was converted.'));
			break;
		}
		// %E0% in an address is an encoded letter.
		const variable = c === '%' ? /^%(?![\da-f]{2}%)[a-z_]\w*%/i.exec(s.slice(i, i + 100)) : null;
		if (variable) {
			shell.unknown.push(variable[0]);
			line += variable[0];
			i += variable[0].length - 1;
		} else line += c;
	}
	let word: string | null = null;
	let inside = false;
	for (let i = 0; i < line.length; i++) {
		const slashes = /^\\+/.exec(line.slice(i));
		if (slashes) {
			const n = slashes[0].length;
			i += n - 1;
			if (line[i + 1] !== '"') word = (word ?? '') + slashes[0];
			else {
				word = (word ?? '') + '\\'.repeat(Math.floor(n / 2));
				if (n % 2) {
					word += '"';
					i++;
				}
			}
		} else if (line[i] === '"') {
			word ??= '';
			if (inside && line[i + 1] === '"') {
				word += '"';
				i++;
			} else inside = !inside;
		} else if (!inside && /\s/.test(line[i]!)) {
			if (word !== null) shell.words.push(word);
			word = null;
		} else word = (word ?? '') + line[i];
	}
	if (inside) throw unclosed('"');
	if (word !== null) shell.words.push(word);
	return shell;
}

// ── Options ───────────────────────────────────────────────────────

/** Every curl 8 option that takes a value, so its value is never mistaken for the address. */
const TAKES_VALUE = new Set(
	`abstract-unix-socket alt-svc aws-sigv4 cacert capath cert cert-type ciphers config connect-timeout connect-to continue-at cookie
	cookie-jar create-file-mode crlfile curves data data-ascii data-binary data-raw data-urlencode delegation dns-interface dns-ipv4-addr
	dns-ipv6-addr dns-servers doh-url dump-header ech egd-file engine etag-compare etag-save expect100-timeout form form-string ftp-account
	ftp-alternative-to-user ftp-method ftp-port ftp-ssl-ccc-mode happy-eyeballs-timeout-ms haproxy-clientip header hostpubmd5 hostpubsha256
	hsts httpsig-algo httpsig-headers httpsig-key httpsig-keyid interface ip-tos ipfs-gateway json keepalive-cnt keepalive-time key key-type
	knownhosts krb libcurl limit-rate local-port login-options mail-auth mail-from mail-rcpt max-filesize max-redirs max-time netrc-file
	noproxy oauth2-bearer output output-dir parallel-max parallel-max-host pass pinnedpubkey preproxy proto proto-default proto-redir proxy
	proxy-cacert proxy-capath proxy-cert proxy-cert-type proxy-ciphers proxy-crlfile proxy-header proxy-key proxy-key-type proxy-pass
	proxy-pinnedpubkey proxy-service-name proxy-tls13-ciphers proxy-tlsauthtype proxy-tlspassword proxy-tlsuser proxy-user proxy1.0 pubkey
	quote random-file range rate referer request request-target resolve retry retry-delay retry-max-time sasl-authzid service-name sigalgs
	socks4 socks4a socks5 socks5-gssapi-service socks5-hostname speed-limit speed-time ssl-sessions stderr telnet-option tftp-blksize
	time-cond tls-max tls13-ciphers tlsauthtype tlspassword tlsuser trace trace-ascii trace-config unix-socket upload-file upload-flags url
	url-query user user-agent variable vlan-priority write-out`.split(/\s+/)
);

/** Options that change only what curl itself prints or how it connects, not the request. */
const QUIET = new Set(
	`silent show-error verbose progress-bar progress-meter show-headers include buffer styled-output fail fail-with-body fail-early globoff
	basic disable keepalive sessionid junk-session-cookies tcp-nodelay tcp-fastopen trace-time trace-ids suppress-connect-headers
	http1.1 http2 http2-prior-knowledge http3 alpn npn ipv4 ipv6 path-as-is create-dirs clobber remove-on-error raw false-start ca-native
	ssl-revoke-best-effort ssl-no-revoke parallel parallel-immediate retry-connrefused retry-all-errors tlsv1 tlsv1.0 tlsv1.1 tlsv1.2 tlsv1.3
	use-ascii compressed-ssh keepalive-time keepalive-cnt happy-eyeballs-timeout-ms xattr remote-time stderr out-null`.split(/\s+/)
);
const SAVES = new Set(['output', 'remote-name', 'remote-name-all', 'remote-header-name', 'output-dir', 'dump-header', 'cookie-jar', 'write-out', 'trace', 'trace-ascii', 'libcurl', 'etag-save']);
const FLAGS = new Set(
	`anyauth append cert-status compressed crlf digest disable-eprt disable-epsv disallow-username-in-url doh-cert-status doh-insecure
	dump-ca-embed follow form-escape ftp-create-dirs ftp-pasv ftp-pret ftp-skip-pasv-ip ftp-ssl-ccc ftp-ssl-control get haproxy-protocol head
	help http0.9 http1.0 http3-only ignore-content-length insecure list-only location location-trusted mail-rcpt-allowfails manual metalink
	mptcp negotiate netrc netrc-optional next ntlm ntlm-wb post301 post302 post303 proxy-anyauth proxy-basic proxy-ca-native proxy-digest
	proxy-http2 proxy-http3 proxy-insecure proxy-negotiate proxy-ntlm proxy-ssl-allow-beast proxy-ssl-auto-client-cert proxy-tlsv1 proxytunnel
	sasl-ir skip-existing socks5-basic socks5-gssapi socks5-gssapi-nec ssl ssl-allow-beast ssl-auto-client-cert ssl-reqd sslv2 sslv3
	tftp-no-options tls-earlydata tr-encoding version`.split(/\s+/)
);
const SHORT: Record<string, string> = Object.fromEntries(
	`a=append E=cert K=config C=continue-at b=cookie c=cookie-jar d=data q=disable D=dump-header f=fail F=form P=ftp-port G=get g=globoff I=head
	H=header h=help 0=http1.0 k=insecure 4=ipv4 6=ipv6 j=junk-session-cookies l=list-only L=location M=manual m=max-time n=netrc :=next
	N=buffer o=output Z=parallel #=progress-bar x=proxy U=proxy-user p=proxytunnel Q=quote r=range e=referer J=remote-header-name
	O=remote-name R=remote-time X=request S=show-error i=show-headers s=silent Y=speed-limit y=speed-time 2=sslv2 3=sslv3 t=telnet-option
	z=time-cond 1=tlsv1 T=upload-file B=use-ascii u=user A=user-agent v=verbose V=version w=write-out`
		.split(/\s+/)
		.map((pair) => [pair[0]!, pair.slice(2)])
);
/** In Windows' own PowerShell, curl is another program (Invoke-WebRequest), and its options are whole words. */
const POWERSHELL = /^-(?:uri|method|headers?|body|contenttype|(?:in|out)file|usebasicparsing|useragent|websession|sessionvariable|credential|timeoutsec|maximumredirection)$/i;
const known = (name: string) => TAKES_VALUE.has(name) || QUIET.has(name) || FLAGS.has(name) || SAVES.has(name);

/** curl's --data-urlencode writes a space as +. */
const encode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
function decode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}
const basename = (path: string) => path.split(/[\\/]/).pop()!;
const piped = uiLabel('The command reads its body from another program. Add the body yourself.');

/** The types curl gives to files in a form, from their extensions. */
const TYPES = new Map(
	`gif=image/gif jpg=image/jpeg jpeg=image/jpeg png=image/png svg=image/svg+xml txt=text/plain htm=text/html html=text/html pdf=application/pdf
	xml=application/xml`.split(/\s+/).map((pair) => pair.split('=') as [string, string])
);
const typeOf = (path = '') => TYPES.get(/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? '');

/** One value in curl's -F syntax: quoted with backslash escapes, or up to a semicolon without the spaces around it. */
function formWord(s: string, i: number, stop: RegExp): [string, number] {
	const end = (from: number) => {
		const length = s.slice(from).search(stop);
		return length < 0 ? s.length : from + length;
	};
	while (s[i] === ' ' || s[i] === '\t') i++;
	if (s[i] === '"') {
		let out = '';
		for (let j = i + 1; j < s.length; j++) {
			if (s[j] === '\\' && /["\\]/.test(s[j + 1] ?? '')) out += s[++j];
			else if (s[j] === '"') return [out, end(j)];
			else out += s[j];
		}
	}
	return [s.slice(i, end(i)).trimEnd(), end(i)];
}

/** curl's name=@"path";type=…;filename="…" syntax. */
function formField(text: string, literal: boolean, notes: UiMessage[]): FormField {
	const at = text.indexOf('=');
	if (at < 0) throw new ToolError(phrase('-F needs a name and a value, like name=value. This one has no “=”: {text}', { text: text.slice(0, 80) }));
	const name = text.slice(0, at);
	const value = text.slice(at + 1);
	if (literal) return { name, text: value };
	const kind = /^[@<]/.test(value) ? value[0] : '';
	const stop = kind === '@' ? /[;,]/ : /;/;
	const [content, first] = formWord(value, kind ? 1 : 0, stop);
	let i = first;
	let type: string | undefined;
	let filename: string | undefined;
	while (i < value.length) {
		if (value[i] === ',') {
			// More files for the same field.
			notes.push(phrase('-F {name}: “{attribute}” was left out.', { name, attribute: value.slice(i + 1, i + 80).trim() }));
			break;
		}
		const start = i + 1 + /^\s*/.exec(value.slice(i + 1))![0].length;
		const key = /^(type|filename|headers|encoder)=/i.exec(value.slice(start))?.[1]?.toLowerCase();
		const [word, end] = formWord(value, start + (key ? key.length + 1 : 0), stop);
		if (key === 'type') type = word.trim();
		else if (key === 'filename') filename = word;
		else if (key) notes.push(phrase('-F {name}: “{attribute}” was left out.', { name, attribute: `${key}=` }));
		// type=text/plain;charset=utf-8
		else if (type) type += `;${word}`;
		else if (word.trim()) notes.push(phrase('curl ends the value of -F {name} at the first semicolon, so the code does too. Use --form-string to keep the rest.', { name }));
		i = end;
	}
	if (kind === '@') filename ??= basename(content);
	if (!type) {
		type = typeOf(filename) ?? (kind ? (typeOf(content) ?? (filename === undefined ? '' : 'application/octet-stream')) : '');
		// Without a file name it's a plain value, which needs no type.
		if (type === 'text/plain' && filename === undefined) type = '';
	}
	const missing = !!kind && content === '-';
	if (missing && !notes.includes(piped)) notes.push(piped);
	return {
		name,
		...(missing ? { text: '' } : kind ? { file: content } : { text: content }),
		...(kind === '<' && !missing ? { inline: true } : {}),
		...(filename === undefined ? {} : { filename }),
		...(type ? { type } : {})
	};
}

export function parseCurl(input: string): CurlRequest {
	const text = input.replace(/\r\n?/g, '\n').trim();
	if (!text) throw new ToolError('Paste a curl command first.');
	if (text.length > CURL_LIMIT) throw new ToolError('Use a command of up to 200,000 characters.');
	if (/[\0\p{Cs}]/u.test(text)) throw new ToolError('This command has characters that a terminal can’t pass on. Copy it again.');
	const shell = shellOf(text);
	const command = text.replace(PROMPT, '').replace(/^[$%>#]\s+(?=\S*curl)/, '');
	const { words, unknown, notes } = shell === 'cmd' ? cmdWords(command) : shellWords(command, shell === 'powershell');
	const start = words.findIndex(isCurl);
	if (start < 0) throw new ToolError('Start with “curl”. In a browser’s network panel, choose Copy → Copy as cURL.');

	const urls: string[] = [];
	const headers: [string, string][] = [];
	const cookies: string[] = [];
	let query: string[] = [];
	const form: FormField[] = [];
	let parts: BodyPart[] = [];
	let hasData = false;
	const given = {
		method: null as string | null, upload: null as string | null, user: null as string | null, bearer: null as string | null,
		get: false, head: false, digest: false, json: false, binary: false, globoff: false
	};
	const request: CurlRequest = {
		method: 'GET', url: '', headers, body: null, auth: null, timeout: null, connectTimeout: null, follow: false, maxRedirects: null,
		insecure: false, proxy: null, compressed: false, notes
	};
	const ignored: string[] = [];
	/** Headers that options ask for. curl leaves each out when -H has one of that name. */
	const own = new Map<string, string>();
	/** Headers that curl adds by itself, but was told not to. */
	const off = new Set<string>();
	const turnOff = (name: string, header: string) => {
		off.add(name.toLowerCase());
		notes.push(phrase('“{header}” only stops curl adding that header. Check that your library doesn’t add it.', { header }));
	};

	const seconds = (value: string, option: string) => {
		const n = Number(value);
		if (!/^\d*\.?\d+$/.test(value) || n > 1e7) throw new ToolError(phrase('{option} needs a number of seconds.', { option }));
		return n || null;
	};
	/** curl puts & before more data only if there is some already. */
	let started = false;
	const addData = (part: BodyPart, join = '&') => {
		if (join && started) parts.push({ text: join });
		parts.push(part);
		started ||= 'file' in part || !!part.text;
		hasData = true;
	};
	/** What another program sends (@-) isn't in the command. It's still a request with a body. */
	const addText = (value: string, join?: string) => {
		if (value === '@-' && !notes.includes(piped)) notes.push(piped);
		addData({ text: value === '@-' ? '' : value }, join);
	};
	const urlencoded = (value: string, option: string): string => {
		// curl looks for a = first, so a@b=c is a value called a@b. Only without one does @ name a file.
		const eq = value.indexOf('=');
		const at = value.indexOf('@');
		if (eq < 0 && at >= 0) {
			notes.push(phrase('{option}: the contents of {file} were left out. Encode and add them yourself.', { option, file: value.slice(at + 1) }));
			return at ? `${value.slice(0, at)}=` : '';
		}
		if (eq < 0) return encode(value);
		return (eq ? `${value.slice(0, eq)}=` : '') + encode(value.slice(eq + 1));
	};

	/** Returns false to stop at --next. */
	function apply(name: string, value: string, shown: string): boolean {
		switch (name) {
			case 'url': urls.push(value); break;
			case 'request':
				if (!/^[\w!#$%&'*+.^`|~-]+$/.test(value)) throw new ToolError(phrase('“{value}” is not a request method.', { value: value.slice(0, 40) }));
				given.method = value;
				break;
			case 'header': {
				if (value.startsWith('@')) {
					notes.push(phrase('Headers in the file {file} were left out. Add them yourself.', { file: value.slice(1) }));
					break;
				}
				const colon = value.search(/[:;]/);
				const header = value.slice(0, Math.max(colon, 0)).trimEnd();
				const content = value.slice(colon + 1).trim();
				// Libraries refuse a name with other characters.
				if (!/^[\w!#$%&'*+.^`|~-]+$/.test(header) || /[\r\n]/.test(value)) {
					// Only how it starts. Without a name, the rest may be a token.
					const word = /^[^\p{L}\p{N}]{0,3}[\p{L}\p{M}-]{0,40}/u.exec(value)![0];
					notes.push(phrase('This header isn’t written as “Name: value”, so it was left out: {header}', { header: word === value ? word : `${word}…` }));
					break;
				}
				// "Name:" stops curl adding a header of its own. "Name;" sends an empty one.
				if (value[colon] === ':' && !content) turnOff(header, value);
				else headers.push([header, value[colon] === ';' ? '' : content]);
				break;
			}
			case 'data': case 'data-ascii': case 'data-binary':
				if (value.startsWith('@') && value !== '@-') {
					addData({ file: value.slice(1) });
					if (name === 'data-binary') given.binary = true;
					else notes.push(phrase('curl removes line breaks from {file} before sending it with -d. The code sends the file as it is.', { file: value.slice(1) }));
				} else addText(value);
				break;
			case 'data-raw': addData({ text: value }); break;
			case 'data-urlencode': addData({ text: urlencoded(value, shown) }); break;
			case 'url-query': {
				const encoded = value.startsWith('+') ? value.slice(1) : urlencoded(value, shown);
				if (encoded) query.push(encoded);
				break;
			}
			case 'json':
				// curl joins JSON to what comes before it as it is.
				if (value.startsWith('@') && value !== '@-') addData({ file: value.slice(1) }, '');
				else addText(value, '');
				given.json = given.binary = true;
				break;
			case 'form': case 'form-string': form.push(formField(value, name === 'form-string', notes)); break;
			case 'user': given.user = value; break;
			case 'oauth2-bearer': given.bearer = value; break;
			case 'user-agent': own.set('User-Agent', value); break;
			case 'referer': own.set('Referer', value.replace(/;auto$/, '')); break;
			case 'range': own.set('Range', `bytes=${value}`); break;
			case 'cookie':
				if (value.includes('=')) cookies.push(value.trim().replace(/;$/, ''));
				else if (value) notes.push(phrase('Cookies in the file {file} were left out. Add them yourself.', { file: value }));
				break;
			case 'digest': given.digest = true; break;
			case 'get': given.get = true; break;
			case 'head': given.head = true; break;
			case 'globoff': given.globoff = true; break;
			case 'follow': case 'location': request.follow = true; break;
			case 'location-trusted':
				request.follow = true;
				notes.push(uiLabel('--location-trusted sends your sign-in to every redirect. Most libraries drop it when the site changes.'));
				break;
			case 'max-redirs': request.maxRedirects = /^\d+$/.test(value) ? Number(value) : null; break;
			case 'insecure': request.insecure = true; break;
			case 'max-time': request.timeout = seconds(value, shown); break;
			case 'connect-timeout': request.connectTimeout = seconds(value, shown); break;
			case 'proxy': request.proxy = value || null; break;
			case 'compressed': request.compressed = true; break;
			case 'upload-file': given.upload = value; break;
			case 'next': return false;
			default:
				if (SAVES.has(name)) {
					const note = uiLabel('The code prints the response instead of saving it to a file.');
					if (name !== 'write-out' && value !== '/dev/null' && value !== '-' && !notes.includes(note)) notes.push(note);
				} else if (!QUIET.has(name)) ignored.push(shown);
		}
		return true;
	}

	let literal = false;
	read: for (let i = start + 1; i < words.length; i++) {
		const w = words[i]!;
		const take = (shown: string) => {
			if (++i >= words.length) throw new ToolError(phrase('{option} needs a value after it.', { option: shown }));
			return words[i]!;
		};
		if (!literal && w === '--') literal = true;
		else if (!literal && w.startsWith('--')) {
			const name = w.slice(2);
			if (TAKES_VALUE.has(name)) {
				if (!apply(name, take(w), w)) break;
			} else if (name.startsWith('expand-') && TAKES_VALUE.has(name.slice(7))) {
				notes.push(phrase('{option} fills in curl variables. Replace each double-braced name in the code yourself.', { option: w }));
				apply(name.slice(7), take(w), w);
			} else if (known(name)) {
				if (!apply(name, '', w)) {
					notes.push(uiLabel('Only the first request was converted. Paste the part after --next as a command of its own.'));
					break;
				}
			} else if (name.startsWith('no-') && known(name.slice(3))) {
				if (name === 'no-location') request.follow = false;
				else if (name === 'no-insecure') request.insecure = false;
				else if (name === 'no-compressed') request.compressed = false;
			} else throw new ToolError(phrase('“{option}” isn’t a curl option this tool knows. Check its spelling or remove it.', { option: w.slice(0, 60) }));
		} else if (!literal && w.length > 1 && w.startsWith('-')) {
			if (POWERSHELL.test(w)) throw new ToolError(phrase('“{option}” isn’t a curl option this tool knows. Check its spelling or remove it.', { option: w }));
			for (let j = 1; j < w.length; j++) {
				const letter = w[j]!;
				const name = SHORT[letter];
				const shown = `-${letter}`;
				if (!name) throw new ToolError(phrase('“{option}” isn’t a curl option this tool knows. Check its spelling or remove it.', { option: shown }));
				if (TAKES_VALUE.has(name)) {
					apply(name, w.slice(j + 1) || take(shown), shown);
					break;
				}
				if (!apply(name, '', shown)) {
					notes.push(uiLabel('Only the first request was converted. Paste the part after --next as a command of its own.'));
					break read;
				}
			}
		} else urls.push(w);
	}

	if (!urls.length) throw new ToolError('The command has no address. Add one, like https://example.com.');
	if (urls.length > 1) notes.push(uiLabel('Only the first address was converted.'));
	if (hasData && form.length) throw new ToolError('curl can’t send -d and -F together. Remove one of them.');

	let url = urls[0]!;
	if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = `http://${url.replace(/^\/+/, '')}`;
	if (!/^https?:/i.test(url)) throw new ToolError('Only http:// and https:// requests can be converted.');
	// Browsers put a backslash before each bracket when they copy a command, because curl reads them as a list.
	if (!given.globoff) {
		const list = url.search(/(?<!\\)\{|(?<!\\|\/\/)\[/);
		if (list >= 0 && /(?<!\\)[\]}]/.test(url.slice(list))) notes.push(uiLabel('curl reads [ ] and { } in an address as a list of addresses. The code uses them as written.'));
		url = url.replace(/\\([[\]{}])/g, '$1');
	}
	if (given.upload !== null) {
		if (/^[-.]?$/.test(given.upload)) throw new ToolError('-T from another program can’t be converted. Name a file.');
		// curl adds the file's name to an address that has none.
		const file = encode(basename(given.upload)).replace(/\+/g, '%20');
		url = url.replace(/^(\w+:\/\/[^/?#]*)((?:\/[^?#]*)?\/)?\??(?=#|$)/, (_, site: string, folder?: string) => `${site}${folder ?? '/'}${file}`);
	}
	if (given.get && hasData) {
		if (parts.some((p) => 'file' in p)) throw new ToolError('-G with data from a file can’t be converted. Paste the data into the command.');
		const data = parts.map((p) => ('text' in p ? p.text : '')).join('');
		// curl then sends nothing of --url-query.
		if (query.length) ignored.push('--url-query');
		query = data ? [data] : [];
		parts = [];
		hasData = false;
	}
	if (query.length) {
		const [base, hash] = url.split(/(?=#)/, 2) as [string, string?];
		url = `${base}${base.includes('?') ? (/[?&]$/.test(base) ? '' : '&') : '?'}${query.join('&')}${hash ?? ''}`;
	}
	if (given.upload !== null) {
		parts = [{ file: given.upload }];
		hasData = given.binary = true;
	}
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new ToolError(phrase('This address can’t be read: {url}', { url: url.slice(0, 200) }));
	}

	// Libraries refuse or drop a sign-in inside the address, so send it the way curl does.
	if (parsed.username || parsed.password) {
		given.user ??= `${decode(parsed.username)}:${decode(parsed.password)}`;
		url = url.replace(/^(https?:\/\/)[^/?#]*@/i, '$1');
	}
	if (given.user !== null) {
		const colon = given.user.indexOf(':');
		if (colon < 0) notes.push(uiLabel('curl would ask for the password. Add it to the code yourself.'));
		request.auth = { user: colon < 0 ? given.user : given.user.slice(0, colon), password: colon < 0 ? '' : given.user.slice(colon + 1), digest: given.digest };
	}
	if (given.bearer !== null) own.set('Authorization', `Bearer ${given.bearer}`);
	if (cookies.length) own.set('Cookie', cookies.join('; '));

	const has = (name: string) => off.has(name) || headers.some(([n]) => n.toLowerCase() === name);
	for (const [name, value] of own)
		if (has(name.toLowerCase())) continue;
		else if (value) headers.push([name, value]);
		// curl names itself unless this is empty.
		else if (name === 'User-Agent') turnOff(name, 'User-Agent:');
	// A sign-in with -u is a header of curl's own too.
	if (has('authorization') && !request.auth?.digest) request.auth = null;
	if (given.json) {
		if (!has('content-type')) headers.push(['Content-Type', 'application/json']);
		if (!has('accept')) headers.push(['Accept', 'application/json']);
	} else if (hasData && given.upload === null && !has('content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);

	request.url = /^[!#-;=?-[\]_a-z~]+$/.test(url) ? url : new URL(url).href;
	request.method = given.method ?? (given.head ? 'HEAD' : given.upload !== null ? 'PUT' : hasData || form.length ? 'POST' : 'GET');
	if (form.length) request.body = { kind: 'form', fields: form };
	else if (hasData) request.body = { kind: 'data', parts, binary: given.binary };
	request.headers = tidyHeaders(request, notes);
	if (ignored.length) notes.push(phrase('Not converted: {options}. The code leaves this out.', { options: [...new Set(ignored)].join(', ') }));
	if (unknown.length) notes.push(phrase('Fill in {values}. A shell would replace these before running curl.', { values: [...new Set(unknown)].join(', ') }));
	return request;
}

/** Libraries set some headers themselves, and break or refuse when these are copied from a browser. */
function tidyHeaders({ headers, body, compressed }: CurlRequest, notes: UiMessage[]): [string, string][] {
	const dropped: string[] = [];
	const out = new Map<string, [string, string]>();
	for (const [name, value] of headers) {
		const lower = name.toLowerCase();
		const automatic = /^(?:content-length|connection|keep-alive|transfer-encoding|te|upgrade)$/.test(lower);
		// The boundary has to match the body that the library builds.
		const boundary = lower === 'content-type' && body?.kind === 'form';
		if (automatic || boundary || (lower === 'accept-encoding' && compressed)) {
			dropped.push(name);
			continue;
		}
		const same = out.get(lower);
		if (same) same[1] += (lower === 'cookie' ? '; ' : ', ') + value;
		else out.set(lower, [name, value]);
	}
	if (dropped.length) notes.push(phrase('Left out headers that the library sets itself: {headers}.', { headers: [...new Set(dropped)].join(', ') }));
	return [...out.values()];
}
