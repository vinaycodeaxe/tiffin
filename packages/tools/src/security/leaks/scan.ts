/**
 * Looks for keys, passwords and tokens in one file. Services' own formats come first, then names that go with a value, then
 * private keys, sign-in tokens and passwords in addresses. It works on bytes, with one sign for each, so places stay the same.
 */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { looksRandom } from '../secrets';
import data from './rules.json';
import { entropy, isInvented, isPlaceholder, keyWeight, nameKind, passwordWeight } from './values';
import { WordSearch } from './words';

/** 3: surely a key, 2: very likely, 1: perhaps. */
export type Weight = 1 | 2 | 3;
export interface Leak {
	/** What found it, as Betterleaks and Gitleaks call it where they have it too. */
	rule: string;
	title: UiMessage;
	weight: Weight;
	/** Where the secret is, in bytes. */
	start: number;
	end: number;
	/** What it's called in the file: DB_PASSWORD. */
	name?: string;
	note?: UiMessage;
}

interface Rule {
	id: string;
	service: string;
	entropy: number;
	words: string[];
	at?: number;
	i?: number;
	not?: string;
	must?: string[];
	form?: string;
	names?: string;
	value?: string;
}
interface Ready {
	id: string;
	service: string;
	entropy: number;
	/** The word starts the format, so it's tried in that place only. */
	at: boolean;
	named: boolean;
	pattern: RegExp;
	value?: RegExp;
	not?: RegExp;
	must: RegExp[];
}

const AFTER_NAME = '[ \\t\\w.-]{0,20}[\\s\'"]{0,3}(?:=|>|:{1,3}=|\\|\\||:|=>|\\?=|,)[\\x60\'"\\s=]{0,5}';
const END = '(?=\\\\?[\'"\\x60]|[\\s;),<&}\\]]|\\\\[nr]|$)';
const ready = (r: Rule): Ready => ({
	id: r.id, service: r.service, entropy: r.entropy, at: !!r.at, named: !!r.names,
	// A name counts in any case, its value perhaps not. So they're two expressions.
	pattern: new RegExp(r.names ? r.names + AFTER_NAME : r.form!, `${r.i || r.names ? 'i' : ''}${r.at ? 'y' : 'g'}`),
	...(r.names && { value: new RegExp(`(${r.value})${END}`, r.i ? 'iy' : 'y') }),
	...(r.not && { not: new RegExp(r.not) }), must: (r.must ?? []).map((m) => new RegExp(m))
});

/** Names of passwords and keys, and where private keys, tokens and addresses start. The code below looks at each. */
const NAMES = ['pass', 'pwd', 'secret', 'token', 'key', 'auth', 'cred', 'bearer', 'salt', 'psw', '_pw'];
const PLACES = ['-----begin', 'putty-user-key-file-', '://', 'eyj', 'curl', 'kind: secret'];

let engine: { search: WordSearch; rules: Ready[]; forms: [rule: number][][] } | undefined;
function start() {
	const rules = [...(data.forms as Rule[]), ...(data.names as Rule[])];
	const words = new Map<string, number[]>([...PLACES, ...NAMES].map((w) => [w, []]));
	rules.forEach((rule, i) => rule.words.forEach((w) => words.set(w, [...(words.get(w) ?? []), i])));
	return { search: new WordSearch([...words.keys()]), rules: rules.map(ready), forms: [...words.values()].map((list) => list.map((i) => [i] as [number])) };
}

const LATIN = new TextDecoder('latin1');
const UTF8 = new TextDecoder();
/** Letters, digits and the signs that join them in names: api_key, api-key, db.password, $token. */
const IN_NAME = new Uint8Array(256);
for (let i = 0; i < 128; i++) if (/[\w.$-]/.test(String.fromCharCode(i))) IN_NAME[i] = 1;

/** Between a name and its value: "name": "value", name = value, name: Type = value, name => value, setItem('name', value), <name>value. */
const BRIDGE = /["'`\])]{0,3}[ \t]{0,20}(?::[ \t]{0,9}[\w.<>|[\]?]{1,40}[ \t]{0,9}=(?!=)|=>|:=|\?=|\|\|=|=(?!=)|:(?!:)|,|>)[ \t]{0,40}(?:\r?\n[ \t]{1,80})?/y;
/** A list of names with their values: {"name": "DB_PASSWORD", "value": "…"}, or the same in YAML or XML. */
const LISTED = /["']{0,2}[ \t]{0,9},?[ \t]{0,9}(?:\r?\n[ \t]{0,80})?["']?value["']?[ \t]{0,9}[:=][ \t]{0,9}/iy;
const QUOTED = /(?:[bru@]{1,2})?(["'`])((?:\\.|(?!\1)[^\\\r\n]){0,2000})\1/iy;
const BARE = /[^\s"'`;,<>(){}[\]|]{1,2000}/y;
/** The rest of a line that has nothing else, as in settings: any sign can be in a password. */
const REST = /[^\s"'`]\S{0,2000}(?=[ \t]*(?:[\r\n]|$)|[ \t]+[#;])/y;
const LINE_START = /^[ \t]*(?:(?:export|set|env|arg)[ \t]+|-[ \t]+)?$/i;
/** In an address, and in a text such as "Server=…;Password=…;". */
const QUERY = /[^\s"'`&#<>]{1,2000}/y;
const PART = /[^\s"'`;]{1,2000}/y;
/** What's between two tags of XML or of a page. */
const TAGGED = /([^<>\r\n]{1,2000})<\//y;
const SCHEME = /(?:Basic|Bearer|Token|Api-?(?:Key|Token))[ \t]+/iy;
/** Files of programs, where a value without quotes is another name. In settings, scripts and notes it's the value. */
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php\d?|java|kts?|scala|groovy|go|rs|swift|m|mm|c|cc|cpp|cxx|h|hh|hpp|cs|vb|fs|dart|ex|exs|erl|clj|lua|pl|pm|r|jl|sol|json5?|jsonc|ipynb|graphql|proto)$/i;
/** Values here are made up more often than not. */
const MADE_UP = /(?:^|\/)(?:__?tests?__?|tests?|testing|testdata|specs?|e2e|fixtures?|mocks?|__mocks__|stubs?|examples?|samples?|demos?|docs?|documentation|tutorials?)\/|[._-](?:test|spec|mock|example|sample|template|dist|tpl)s?(?:\.|$)|\.(?:md|mdx|rst|adoc)$/i;
const ALLOWED = /(?:gitleaks|betterleaks):allow|pragma:? allowlist secret|trufflehog:ignore|noqa: ?S10[5-7]/i;

const SERVICE_TEST = /[_-](?:test|sandbox|dev)[_-]/i;
const examples = new Set<number>(data.examples);
const hash = (text: string) => {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
	return h;
};

const PRIVATE = uiLabel('Private key');
const PASSWORD = uiLabel('Password');
const KEY = uiLabel('Key or token');
const ADDRESS = uiLabel('Password in an address');
const SIGN_IN = uiLabel('Sign-in token');
const FOR_TESTS = uiLabel('By its name, this key is for tests. It can’t reach real data or money.');
const LOCKED = uiLabel('It has a passphrase of its own. Without that, nobody can use it.');

/** Each try is short, so this only matters in a file that's made to keep us busy. Then the rest is left after some seconds. */
const OFTEN = 20_000;
const LONGEST = 5000;
const inQuotes = (line: string) => ['"', "'", '`'].some((q) => line.split(q).length % 2 === 0);

/** All secrets in the bytes of one file, in order. `path` says what kind of file it is. `unfinished` is called if a part wasn't looked at. */
export function findLeaks(bytes: Uint8Array, path = '', unfinished?: () => void): Leak[] {
	const { search, rules, forms } = (engine ??= start());
	let text = '';
	const leaks: Leak[] = [];
	const whole = new Set<number>();
	/** How often each rule was tried. */
	const tries = new Uint32Array(rules.length);
	const places = new Uint32Array(PLACES.length);
	let begun = 0;
	let extra = 0;
	let late = false;
	function enough(count: number): boolean {
		if (count <= OFTEN || late) return late && count > OFTEN;
		begun ||= Date.now();
		if (++extra % 256 === 0 && Date.now() - begun > LONGEST) {
			late = true;
			unfinished?.();
		}
		return late;
	}
	let named = 0;
	/** Where the part of Kubernetes that was read last ends, and where the next private key does. */
	let done = 0;
	let keyEnd = -1;
	/** A service's name in the lines before a value says whose it is. */
	const nearby: [at: number, rule: number][] = [];
	const inCode = CODE.test(path);
	const madeUp = MADE_UP.test(path);

	const add = (leak: Omit<Leak, 'start' | 'end'>, from: number, length: number) => void leaks.push({ ...leak, start: from, end: from + length });
	const right = (rule: Ready, value: string) => entropy(value) > rule.entropy - 1e-9 && !rule.not?.test(value) && rule.must.every((m) => m.test(value)) && !examples.has(hash(value)) && !isInvented(value);
	function service(rule: Ready, value: string, from: number, weight: Weight, name?: string) {
		const test = SERVICE_TEST.test(value.slice(0, 24));
		add({ rule: rule.id, title: rule.service, weight: test ? 1 : weight, name, ...(test && { note: FOR_TESTS }) }, from, value.length);
	}
	function form(rule: Ready, at: number) {
		const { pattern } = rule;
		pattern.lastIndex = at;
		for (let match; (match = pattern.exec(text)); ) {
			if (rule.named) {
				rule.value!.lastIndex = pattern.lastIndex;
				const value = rule.value!.exec(text)?.[1];
				if (value && right(rule, value)) service(rule, value, pattern.lastIndex, 2);
			} else {
				const value = match.slice(1).find((v) => v) ?? match[0];
				if (right(rule, value)) service(rule, value, match.index + match[0].indexOf(value), 3);
			}
			if (rule.at) return;
			if (pattern.lastIndex === match.index) pattern.lastIndex++;
		}
	}

	/** Programs for browsers are often one long line, where names and values are only short forms. Places come in order. */
	let line = 0;
	let looked = 0;
	const inLongLine = (at: number) => {
		for (; looked < at; looked++) if (bytes[looked] === 10) line = looked + 1;
		return at - line > 5000;
	};

	function general(at: number, word: string) {
		if (at < named) return;
		let from = at;
		let to = at + word.length;
		while (from > 0 && IN_NAME[bytes[from - 1]!] && at - from < 80) from--;
		while (IN_NAME[bytes[to]!] && to - at < 80) to++;
		named = to;
		let name = text.slice(from, to);
		const option = name.startsWith('--');
		name = name.replace(/^[-.$]+|[-.]+$/g, '');
		const kind = nameKind(name);
		if (!kind || inLongLine(from)) return;
		BRIDGE.lastIndex = LISTED.lastIndex = to;
		const gap = LISTED.exec(text) ?? BRIDGE.exec(text) ?? (option && bytes[to] === 32 ? [' '] : null);
		// A comma is between a name and its value in a call, setItem('token', '…'), and between equals in a list.
		if (!gap || (/^[^:=>]*,/.test(gap[0]) && !gap[0].includes('value') && (gap[0].includes('\n') || !/\(\s{0,9}["'`]$/.test(text.slice(Math.max(0, from - 11), from))))) return;
		let begin = to + gap[0].length;
		const read = (signs: RegExp) => ((signs.lastIndex = begin), signs.exec(text)?.[0] ?? '');
		QUOTED.lastIndex = TAGGED.lastIndex = begin;
		const quoted = QUOTED.exec(text);
		let value: string;
		if (gap[0] === '>') {
			// <password>…</password>, but not Promise<Token> or a text with <password> in it.
			if (bytes[from - 1] !== 60) return;
			value = TAGGED.exec(text)?.[1] ?? '';
		} else if (quoted) {
			value = quoted[2]!;
			begin += quoted[0].length - value.length - 1;
		} else {
			if (/^["'`\])]{0,3}[ \t]*,/.test(gap[0])) return;
			const before = text.slice(text.lastIndexOf('\n', from - 1) + 1, from);
			const isPart = gap[0] === '=' && inQuotes(before);
			// In a program, this is the name of something else, unless it's in the middle of a text.
			if (inCode && !isPart) return;
			value = gap[0] === '=' && /[?&]$/.test(before) ? read(QUERY) : isPart ? read(PART) : (LINE_START.test(before) && read(REST).replace(/[;,]$/, '')) || read(BARE);
		}
		SCHEME.lastIndex = begin;
		const scheme = SCHEME.exec(text);
		if (scheme) {
			begin += scheme[0].length;
			value = quoted ? value.slice(scheme[0].length) : read(BARE);
		}
		if (!value || examples.has(hash(value))) return;
		// Letters outside English take more than one byte.
		const length = value.length;
		if (/[^\0-\x7f]/.test(value)) value = UTF8.decode(bytes.subarray(begin, begin + length));
		const pair = scheme && /^basic/i.test(scheme[0]) ? decoded(value) : '';
		const weight = pair ? (/^[^:]{1,200}:.{3,}/.test(pair) && !isPlaceholder(pair.slice(pair.indexOf(':') + 1)) ? 2 : 0) : kind === 'password' ? passwordWeight(name, value) : keyWeight(value);
		if (!weight || (madeUp && weight === 1)) return;
		// The name of a service nearby, and a value in its format, say whose key it is.
		for (let i = nearby.length - 1; i >= 0 && begin - nearby[i]![0] < 600; i--) {
			const rule = rules[nearby[i]![1]]!;
			if (!rule.value) continue;
			rule.value.lastIndex = begin;
			if (rule.value.exec(text)?.[1] === value && right(rule, value)) return service(rule, value, begin, 2, name);
		}
		if (/secret_?access_?key/i.test(name) && /^[A-Za-z\d/+]{40}$/.test(value)) return add({ rule: 'aws-secret-access-key', title: 'Amazon Web Services', weight: madeUp ? 1 : 3, name }, begin, length);
		add({ rule: kind === 'password' ? 'generic-password' : 'generic-api-key', title: kind === 'password' ? PASSWORD : KEY, weight: madeUp ? 1 : weight, name }, begin, length);
	}

	search.search(bytes, (word, at) => {
		text ||= LATIN.decode(bytes);
		if (word < PLACES.length) {
			if (enough(++places[word]!)) return;
			if (word === 0) {
				if (keyEnd < at) keyEnd = text.indexOf('-----END', at);
				if (keyEnd < 0) keyEnd = Infinity;
				else if (keyEnd < Infinity) privateKey(text, at, keyEnd, add);
			}
			else if (word === 1) putty(text, at, add);
			else if (word === 2) address(text, at, madeUp, add);
			else if (word === 3) token(text, at, madeUp, add);
			else if (word === 4) curl(text, at, madeUp, add);
			else if (at >= done) done = kubernetes(text, done, at, madeUp, add);
		} else if (word < PLACES.length + NAMES.length) general(at, NAMES[word - PLACES.length]!);
		for (const [i] of forms[word]!) {
			const rule = rules[i]!;
			if (rule.named) nearby.push([at, i]);
			if (rule.at) {
				if (!enough(++tries[i]!)) form(rule, at);
			}
			else if (!whole.has(i)) {
				whole.add(i);
				form(rule, 0);
			}
		}
	});
	return settle(leaks, text);
}

/** One for each place, the surest first, without the ones that somebody has marked as harmless. */
function settle(leaks: Leak[], text: string): Leak[] {
	if (!leaks.length) return leaks;
	const general = (l: Leak) => Number(l.rule.startsWith('generic-'));
	const taken = new Uint8Array(text.length + 1);
	const kept = leaks.sort((a, b) => general(a) - general(b) || b.weight - a.weight || b.end - b.start - (a.end - a.start)).filter(({ start, end }) => {
		if (taken.subarray(start, end).includes(1)) return false;
		taken.fill(1, start, end);
		return true;
	});
	return kept.sort((a, b) => a.start - b.start).filter((leak) => {
		const before = text.slice(Math.max(0, leak.start - 400), leak.start);
		const after = text.slice(leak.end, leak.end + 400);
		return !ALLOWED.test(before.slice(before.lastIndexOf('\n') + 1)) && !ALLOWED.test(after.split('\n', 1)[0]!);
	});
}

type Add = (leak: Omit<Leak, 'start' | 'end'>, from: number, length: number) => void;
function decoded(value: string): string {
	try {
		return atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, ''));
	} catch {
		return '';
	}
}

/** The start of OpenSSH's form for a key without a passphrase, in Base64. */
const OPEN_SSH = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbm';
const PEM = /-----BEGIN ((?:[A-Z\d]{1,20} ){0,4})PRIVATE KEY(?: BLOCK)?-----/y;
function privateKey(text: string, at: number, end: number, add: Add) {
	PEM.lastIndex = at;
	const [start = '', kind = ''] = PEM.exec(text) ?? [];
	const from = at + start.length;
	if (!start || end - from < 64 || end - from > 40_000) return;
	const inside = text.slice(from, end);
	// In JSON and programs, lines end in \n as text. Quotes and plus signs join them.
	const body = inside.replace(/\\[nrt]|["'+,\s\\]/g, '');
	// Lines about the key can come first, and each line can start with a sign that makes it a comment.
	const first = body.search(/[A-Za-z\d+/=]{60}/);
	const line = body.slice(first, first + 60);
	if (first < 0 || first > 1000 || ![/[a-z]/, /[A-Z]/, /\d/].every((kind) => kind.test(line)) || /\.{3}|…|x{8}|\*{3}/i.test(body)) return;
	const locked = /ENCRYPTED/.test(kind) || /Proc-Type:4,?ENCRYPTED/.test(body) || (kind.startsWith('OPENSSH') && !body.includes(OPEN_SSH));
	const google = /"auth_provider_x509_cert_url"|"client_x509_cert_url"/.test(text.slice(at, end + 2000));
	add({ rule: 'private-key', title: google ? 'Google Cloud' : PRIVATE, weight: locked ? 1 : 3, name: `${kind}PRIVATE KEY`, ...(locked && { note: LOCKED }) }, at, (/^-----END [A-Z\d ]{1,90}-----/.exec(text.slice(end, end + 110))?.[0].length ?? 8) + end - at);
}

const PPK = /PuTTY-User-Key-File-[23]: [\w-]{3,40}\r?\nEncryption: ([\w-]{3,20})\r?\n[\s\S]{0,8000}?Private-Lines: \d+\r?\n((?:[\w+/=]{1,64}\r?\n?){1,200})/y;
function putty(text: string, at: number, add: Add) {
	PPK.lastIndex = at;
	const match = PPK.exec(text);
	if (match) add({ rule: 'putty-private-key', title: PRIVATE, weight: match[1] === 'none' ? 3 : 1, name: 'PuTTY', ...(match[1] !== 'none' && { note: LOCKED }) }, at + match[0].length - match[2]!.length, match[2]!.trimEnd().length);
}

const LOGIN = /:\/\/((?:[^\s:/@"'`<>[\]{}$%]|%[\da-f]{2}){0,100}):([^\s/@"'`<>]{3,200})@(\[[\da-f:]+\]|[\w.-]{1,250})/y;
/** Computers that only the same program or network reaches. */
const LOCAL = /^(?:localhost|127\.|0\.0\.0\.0|\[|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|host\.docker)|^[^.]+$|\.(?:local|internal|test|localhost|lan|example|invalid)$/i;
function address(text: string, at: number, madeUp: boolean, add: Add) {
	LOGIN.lastIndex = at;
	const match = LOGIN.exec(text);
	if (!match) return;
	const [, user = '', password = '', host = ''] = match;
	const scheme = /[a-z][a-z\d+.-]{0,30}$/i.exec(text.slice(Math.max(0, at - 31), at))?.[0] ?? '';
	if (!scheme || isPlaceholder(password) || /(?:^|\.)example(?:\.(?:com|org|net))?\.?$|^(?:host|hostname|server|domain)(?:\.(?:com|tld))?$/i.test(host) || password.toLowerCase() === user.toLowerCase() || /^(?:passw(?:or)?d?|pass|pwd|pw|secret|postgres|mysql|root|admin|user|rabbitmq|redis|mongo)$/i.test(password)) return;
	const random = looksRandom(password);
	add({ rule: 'generic-credential-uri', title: ADDRESS, weight: madeUp || (LOCAL.test(host) && !random) ? 1 : LOCAL.test(host) ? 2 : 3, name: `${scheme}://${host}` }, at + 4 + user.length, password.length);
}

const JWT = /(?<![\w.-])(eyJ[\w-]{10,2000})\.([\w-]{10,8000})\.([\w-]{10,2000})(?![\w-])/y;
function token(text: string, at: number, madeUp: boolean, add: Add) {
	JWT.lastIndex = at;
	const match = JWT.exec(text);
	if (!match) return;
	const head = json(match[1]!);
	const claims = json(match[2]!);
	// Its parts are JSON. Supabase's keys for everybody ("anon") and for one's own computer, and the example on jwt.io, aren't secrets.
	if (!head || typeof head.alg !== 'string' || claims?.role === 'anon' || claims?.iss === 'supabase-demo' || (claims?.sub === '1234567890' && typeof claims.name === 'string')) return;
	const old = typeof claims?.exp === 'number' && claims.exp > 0 && claims.exp * 1000 < Date.now();
	const strong = claims?.role === 'service_role';
	add({
		rule: 'jwt', title: strong ? 'Supabase' : SIGN_IN, name: 'JWT', weight: old || madeUp ? 1 : strong ? 3 : 2,
		...(old && { note: phrase('It was good until {date}.', { date: new Date((claims!.exp as number) * 1000).toISOString().slice(0, 10) }) })
	}, at, match[0].length);
}
function json(part: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(decoded(part));
		return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

const USER = /curl\b(?:[^\n\\]|\\\r?\n|\\.){0,1000}?\s(?:-u|--user)[ =]?\s{0,3}["']?([^\s:"']{0,200}):["']?([^\s"']{3,200})/y;
function curl(text: string, at: number, madeUp: boolean, add: Add) {
	USER.lastIndex = at;
	const match = USER.exec(text);
	if (!match) return;
	const password = match[2]!;
	if (isPlaceholder(password) || /^(?:passw(?:or)?d|pass|pwd|secret|token)$/i.test(password)) return;
	add({ rule: 'curl-auth-user', title: PASSWORD, weight: madeUp ? 1 : 2, name: 'curl -u' }, at + match[0].length - password.length, password.length);
}

/** A Secret for Kubernetes. Its values are only written in Base64, which anybody can read. */
function kubernetes(text: string, last: number, at: number, madeUp: boolean, add: Add): number {
	// Several are in one file, with --- between them. The values can come before "kind" as well.
	const begin = Math.max(last, at - 50_000);
	const before = text.slice(begin, at);
	const from = begin + Math.max(0, before.lastIndexOf('\n---'));
	const part = `${text.slice(from, at)}${text.slice(at, at + 50_000).split('\n---', 1)[0]!}\n`;
	const entry = /^[ \t]+["']?([\w.-]{1,100})["']?:[ \t]*["']?([^\s"'#|>]{4,8000})/gm;
	for (const section of part.matchAll(/^(data|stringData):[^\S\n]*\n((?:[ \t]+[^\n]*\n|(?:#[^\n]*)?\n)+)/gm)) {
		const start = from + section.index + section[0].length - section[2]!.length;
		for (const match of section[2]!.matchAll(entry)) {
			const [all, name = '', value = ''] = match;
			const inside = section[1] === 'data' ? decoded(value).trim() : value;
			if (inside.length < 4 || isPlaceholder(inside) || /user(?:name)?(?:_in)?$|host$|name$|address$|url$/i.test(name) || /^(?:[a-z][a-z\d+.-]*:\/\/[^@]*|[\w.-]+)$/i.test(inside) && !passwordWeight(name, inside) && !looksRandom(inside)) continue;
			add({ rule: 'kubernetes-secret-yaml', title: nameKind(name) === 'password' ? PASSWORD : KEY, weight: madeUp ? 1 : 2, name }, start + match.index + all.length - value.length, value.length);
		}
	}
	return from + part.length;
}
