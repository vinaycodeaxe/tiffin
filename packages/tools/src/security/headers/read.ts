/**
 * Reads what a web server answered, as curl, browsers and HAR recordings show it: one answer or several in a row.
 * Nothing is fetched. What people paste can be cut, wrapped or mixed with other lines, so what isn't a header is left out.
 */
import { ToolError, uiLabel } from '@tiffin/core';
import { base64ToUtf8, htmlDecode } from '../../lib/codec';

/** Characters that can be pasted. A page with its headers fits. */
export const PASTE_LIMIT = 2_000_000;
/** More answers than that come from a recording, where only the pages count. */
const MOST = 200;

export interface Answer {
	/** Where it came from, as far as the text says. */
	url: string | null;
	status: number | null;
	headers: [name: string, value: string][];
	/** The `Origin` that was asked with, which CORS headers answer. */
	origin: string | null;
	/** As curl names it, for example TLSv1.3. */
	tls: string | null;
	/** Policies that the page itself has in a <meta> tag. */
	meta: string[];
}

/** Something a page loaded, for working out a policy. */
export interface Loaded {
	directive: string;
	/** 'self' for the page's own site. */
	source: string;
}

export interface Reading {
	answers: Answer[];
	/** What there was to read: whole answers, a recording, or only a policy. */
	kind: 'answers' | 'recording' | 'policy';
	/** From a recording: what the first page loaded, and from where. */
	loaded: Loaded[];
}

export const values = (answer: Answer, name: string) => answer.headers.filter(([n]) => n.toLowerCase() === name).map(([, value]) => value);
/** All values of a header as one, which is how browsers read most of them. */
export const joined = (answer: Answer, name: string) => {
	const all = values(answer, name);
	return all.length ? all.join(', ') : null;
};
export const isRedirect = ({ status }: Answer) => status !== null && status >= 300 && status < 400 && status !== 304;
/** Whether browsers show it as a page. Without a type they guess, and mostly find a page. */
export const isPage = (answer: Answer) => !isRedirect(answer) && /^\s*(?:text\/html|application\/xhtml\+xml|$)/i.test(joined(answer, 'content-type') ?? '');

const blank = (): Answer => ({ url: null, status: null, headers: [], origin: null, tls: null, meta: [] });

// ── Policies ────────────────────────────────────────────────────────

const DIRECTIVE = /^(?:(?:default|script|style|img|connect|font|object|media|frame|child|worker|manifest|prefetch|fenced-frame)-src(?:-elem|-attr)?|base-uri|form-action|frame-ancestors|sandbox|report-uri|report-to|require-trusted-types-for|trusted-types|upgrade-insecure-requests|block-all-mixed-content)(?=$|[\s;])/i;

/** What isn't read as tags, up to its end or that of the page. */
const ASIDE = /<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
/** The policies in a page's <meta> tags. Browsers only look for them in its head. */
export function metaPolicies(page: string): string[] {
	const html = page.replace(ASIDE, '').split(/<body[\s>]|<\/head\s*>/i, 1)[0]!;
	const found: string[] = [];
	const start = /<meta\s/gi;
	for (let match; (match = start.exec(html)); ) {
		// From one tag's end to the next one's start, so text made of openings doesn't take long.
		const end = html.indexOf('>', match.index);
		if (end < 0) break;
		start.lastIndex = end;
		const tag = html.slice(match.index, Math.min(end, match.index + 20_000));
		const field = (name: string) => {
			const value = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
			return value ? (value[1] ?? value[2] ?? value[3] ?? '') : '';
		};
		if (/^content-security-policy$/i.test(field('http-equiv').trim()) && field('content').trim()) found.push(htmlDecode(field('content')).trim());
	}
	return found;
}

// ── Text from a terminal or a browser ─────────────────────────────────

const STATUS = /^\s*HTTP\/\d(?:\.\d)?\s+(\d{3})(?:\s|$)/i;
const HEADER = /^\s*([!#$%&'*+.^_`|~\w-]{1,100}):(?:[ \t]+|$|(?=\S))(.*)$/;
/** A header's name and value. An address at the start of a wrapped line looks like one. */
const headerOf = (line: string) => {
	const header = HEADER.exec(line);
	return header && !/^(?:https?|wss?|blob|data|ftp)$/i.test(header[1]!) ? header : null;
};
/** Colours that terminals keep in saved output. */
// eslint-disable-next-line no-control-regex
const COLOURS = /\u001b\[[\d;]*[A-Za-z]/g;
/** curl's progress, which can stand before the first line of an answer. */
const PROGRESS = /^[\s\d:.%kKMGTP-]*(?=[<>*] )/;
const METER = /^\s*(?:%\s+Total|Dload\s|(?:[\d.]+[kKMGTP]?|[\d-]+:[\d-]+:[\d-]+)(?:\s+(?:[\d.]+[kKMGTP]?|[\d-]+:[\d-]+:[\d-]+)){6,}\s*$)/;

/** Headers that browsers' own tools show by name alone, with the value on the next line. */
const KNOWN = new Set(
	`accept-ch accept-ranges access-control-allow-credentials access-control-allow-headers access-control-allow-methods access-control-allow-origin
	access-control-expose-headers access-control-max-age age alt-svc cache-control cf-cache-status cf-ray connection content-disposition content-encoding
	content-language content-length content-security-policy content-security-policy-report-only content-type cross-origin-embedder-policy
	cross-origin-opener-policy cross-origin-resource-policy date etag expires feature-policy keep-alive last-modified link location nel origin-agent-cluster
	p3p permissions-policy pragma referrer-policy report-to reporting-endpoints retry-after server server-timing set-cookie strict-transport-security
	timing-allow-origin transfer-encoding vary via x-aspnet-version x-aspnetmvc-version x-cache x-content-type-options x-dns-prefetch-control
	x-download-options x-frame-options x-generator x-permitted-cross-domain-policies x-powered-by x-request-id x-robots-tag x-runtime
	x-ua-compatible x-xss-protection`.split(/\s+/)
);
/** Long values that get wrapped on the way. */
const WRAPPED = /^(?:content-security-policy(?:-report-only)?|permissions-policy|feature-policy)$/i;

/** Lines of a server's settings, which name headers too: nginx's add_header and Apache's Header set. */
const SETTING = /^\s*(?:add_header|Header(?:\s+always)?\s+(?:set|add|append|merge))\s+"?([\w-]+)"?\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+?))(?:\s+always)?\s*;?\s*$/i;

/** What curl -v says beside the answers: who was asked, with which encryption. */
class Talk {
	private secure = false;
	private tls: string | null = null;
	private path = '';
	private host = '';
	private origin: string | null = null;

	said(line: string): void {
		if (/^(?:Host \S+ was resolved|\s*Trying )/.test(line)) [this.secure, this.tls] = [false, null];
		const version = /^SSL connection using (\S+)/.exec(line)?.[1];
		if (version) [this.secure, this.tls] = [true, version];
		const port = /^Connected to .+ port (\d+)/.exec(line)?.[1];
		if (port === '443') this.secure = true;
	}
	asked(line: string): void {
		const request = /^[A-Z]+ (\S+) HTTP\//.exec(line);
		if (request) [this.path, this.host, this.origin] = [request[1]!, '', null];
		const header = HEADER.exec(line);
		if (/^host$/i.test(header?.[1] ?? '')) this.host = header![2]!.trim();
		if (/^origin$/i.test(header?.[1] ?? '')) this.origin = header![2]!.trim();
	}
	answer(): Answer {
		const url = address(`${this.secure ? 'https' : 'http'}://${this.host}${this.path.startsWith('/') ? this.path : '/'}`);
		return { ...blank(), url: this.host ? url : null, origin: this.origin, tls: this.tls };
	}
}

/** A web address as browsers write it, or null. */
export function address(text: string, base?: string | null): string | null {
	try {
		const url = new URL(text.trim(), base ?? undefined);
		return /^https?:$/.test(url.protocol) ? url.href : null;
	} catch {
		return null;
	}
}

function fromLines(text: string): Answer[] {
	const lines = text.replace(COLOURS, '').split(/\r\n|\r|\n/);
	// With -v and -I, curl shows each header twice. The marked lines also say what was asked.
	const marked = lines.some((line) => STATUS.test(line.replace(PROGRESS, '').replace(/^< /, '')) && /< HTTP/.test(line));
	const talk = new Talk();
	const answers: Answer[] = [];
	const current = () => answers.at(-1);
	/** Lines of the page itself come after the headers. What people copy from a browser can have empty lines in between. */
	let body: string[] | null = null;
	/** Inside what the browser asked. That has the visitor's own cookies. */
	let request = false;
	/** Some browsers show a name and its value on two lines. */
	let expected = false;
	const close = () => {
		if (body && current()) current()!.meta = metaPolicies(body.join('\n'));
		body = null;
	};
	const begin = (next: Answer) => {
		close();
		answers.push(next);
	};
	const add = (name: string, value: string) => {
		if (!current()) begin(talk.answer());
		current()!.headers.push([name, value.trim()]);
	};
	for (const raw of lines) {
		let line = raw;
		if (marked) {
			const [, mark, rest = ''] = /^([<>*]) ?(.*)$/.exec(raw.replace(PROGRESS, '')) ?? [];
			if (mark === '*') talk.said(rest);
			if (mark === '>') talk.asked(rest);
			if (mark !== '<') {
				if (!mark) body?.push(raw);
				continue;
			}
			line = rest;
		}
		const status = STATUS.exec(line);
		if (status) {
			request = false;
			begin({ ...talk.answer(), status: Number(status[1]) });
			continue;
		}
		if (body) {
			body.push(line);
			continue;
		}
		if (!line.trim()) {
			request = false;
			if (current()?.status) body = [];
			continue;
		}
		if (line.length < 400 && METER.test(line)) continue;
		if (/^\s*(?:[A-Z]{3,7} \S+ HTTP\/[\d.]+\s*$|Request Headers\b)/.test(line)) request = true;
		if (/^\s*Response Headers\b/.test(line)) request = false;
		const code = /^\s*(?::status:?|Status(?: Code)?:)\s*(\d{3})\b/i.exec(line)?.[1];
		if (code) {
			if (!current() || current()!.status || current()!.headers.length) begin(talk.answer());
			current()!.status = Number(code);
			continue;
		}
		const asked: string | undefined = /^\s*Request URL:?\s*(\S*)/i.exec(line)?.[1] ?? (expected ? line : undefined);
		expected = asked === '';
		if (asked !== undefined) {
			if (asked) begin({ ...blank(), url: address(asked) });
			continue;
		}
		if (request) continue;
		const setting = SETTING.exec(line);
		if (setting) {
			add(setting[1]!, (setting[2] ?? setting[3] ?? setting[4] ?? '').replace(/\\(.)/g, '$1'));
			continue;
		}
		const header = headerOf(line);
		const last = current()?.headers.at(-1);
		if (header) add(header[1]!, header[2]!.replace(/\s+\[following\]$/, ''));
		else if (last && !last[1]) last[1] = line.trim();
		else if (KNOWN.has(line.trim().toLowerCase())) add(line.trim(), '');
		// A title such as "Response Headers" isn't the rest of a policy.
		else if (last && WRAPPED.test(last[0]) && !/^\s*[A-Z]\w+(?: \w+)*:?\s*$/.test(line)) last[1] += ` ${line.trim()}`;
	}
	close();
	// "100 Continue", "103 Early Hints" and a proxy's "Connection established" come before the real answer.
	return answers.filter(({ status, headers }) => headers.length && !(status && status < 200));
}

/** Each answer after a redirect comes from where the one before pointed to. */
function follow(answers: Answer[], start: string | null): void {
	if (answers[0] && !answers[0].url) answers[0].url = start;
	answers.forEach((answer, i) => {
		const before = answers[i - 1];
		if (answer.url || !before || !isRedirect(before)) return;
		answer.url = address(joined(before, 'location') ?? '', before.url);
	});
	// "Location: https://example.com/" says what an address without it must have been.
	const first = answers[0];
	const to = first && !first.url && isRedirect(first) ? address(joined(first, 'location') ?? '') : null;
	if (to?.startsWith('https:') && !values(first!, 'strict-transport-security').length && answers.length > 1) first!.url = to.replace(/^https/, 'http');
}

// ── Recordings ──────────────────────────────────────────────────────

interface Entry {
	request?: { url?: string; headers?: { name?: string; value?: string }[] };
	response?: { status?: number; headers?: { name?: string; value?: string }[]; content?: { mimeType?: string; text?: string; encoding?: string } };
	_resourceType?: string;
}

/** What a request was for, as browsers say in Sec-Fetch-Dest, or as Chrome's recordings do. */
const DESTINATIONS: Record<string, string> = {
	script: 'script-src', style: 'style-src', stylesheet: 'style-src', image: 'img-src', font: 'font-src', video: 'media-src', audio: 'media-src', track: 'media-src', media: 'media-src', texttrack: 'media-src',
	iframe: 'frame-src', frame: 'frame-src', manifest: 'manifest-src', worker: 'worker-src', sharedworker: 'worker-src', serviceworker: 'worker-src', object: 'object-src', embed: 'object-src',
	empty: 'connect-src', xhr: 'connect-src', fetch: 'connect-src', websocket: 'connect-src', eventsource: 'connect-src', ping: 'connect-src'
};

function fromRecording(text: string): Reading {
	let entries: Entry[];
	try {
		const { log } = JSON.parse(text) as { log?: { entries?: Entry[] } };
		if (!Array.isArray(log?.entries)) throw new TypeError();
		entries = log.entries.filter((e) => typeof e?.request?.url === 'string' && e.response && typeof e.response === 'object');
	} catch (cause) {
		throw new ToolError('This isn’t a HAR recording.', 'Save it again from your browser’s Network panel.', { cause });
	}
	const list = (headers: unknown): [string, string][] => (Array.isArray(headers) ? headers : []).filter((h) => typeof h?.name === 'string' && typeof h.value === 'string').map((h) => [h.name, h.value]);
	const asked = (entry: Entry, name: string) => list(entry.request!.headers).find(([n]) => n.toLowerCase() === name)?.[1];
	const goal = (entry: Entry) => asked(entry, 'sec-fetch-dest') ?? entry._resourceType ?? '';
	const html = (entry: Entry) => /html/i.test(entry.response!.content?.mimeType ?? '');
	const marked = entries.filter((e) => goal(e) === 'document');
	const pages = marked.length ? marked : entries.filter((e) => html(e)).slice(0, 1);
	const answers = (pages.length ? pages : entries).slice(0, MOST).map((entry): Answer => {
		const { content, headers, status } = entry.response!;
		const source = typeof content?.text === 'string' ? content.text : '';
		// Several cookies are one entry with line breaks in Chrome's recordings.
		const split = list(headers).flatMap(([name, value]) => (/^set-cookie$/i.test(name) ? value.split('\n').map((v): [string, string] => [name, v]) : [[name, value] as [string, string]]));
		return {
			...blank(), url: address(entry.request!.url!), status: status || null, headers: split, origin: asked(entry, 'origin') ?? null,
			meta: html(entry) && source ? metaPolicies(content!.encoding === 'base64' ? decoded(source) : source) : []
		};
	});
	return { answers: answers.filter((a) => a.headers.length), kind: 'recording', loaded: loadedBy(entries, pages.at(-1), goal, asked) };
}
function decoded(text: string): string {
	try {
		return base64ToUtf8(text);
	} catch {
		return '';
	}
}

/** Where a page's scripts, pictures and connections came from. What an embedded page loads follows that page's own policy. */
function loadedBy(entries: Entry[], page: Entry | undefined, goal: (e: Entry) => string, asked: (e: Entry, name: string) => string | undefined): Loaded[] {
	const origin = (url: string | undefined) => {
		try {
			return new URL(url ?? '').origin.replace(/^ws/, 'http');
		} catch {
			return '';
		}
	};
	const own = origin(page?.request!.url);
	if (!own) return [];
	const framed = new Set(entries.filter((e) => /^i?frame$/.test(goal(e))).map((e) => origin(e.request!.url)).filter((o) => o !== own));
	const found = new Map<string, Loaded>();
	for (const entry of entries) {
		const directive = DESTINATIONS[goal(entry)];
		const { url = '' } = entry.request!;
		if (!directive || !/^(?:https?|wss?):/i.test(url) || (directive !== 'frame-src' && framed.has(origin(asked(entry, 'referer'))))) continue;
		const from = origin(url);
		const source = from === own ? "'self'" : /^ws/i.test(url) ? from.replace(/^http/, 'ws') : from;
		// A browser takes almost any sign in a name, and a semicolon would start a line of its own in a policy.
		if (source !== "'self'" && !/^(?:https?|wss?):\/\/[\w.:[\]-]+$/.test(source)) continue;
		found.set(`${directive} ${source}`, { directive, source });
	}
	return [...found.values()];
}

// ── Anything people paste ───────────────────────────────────────────

/** `start` is the address that was asked first, if the page knows it. It only counts when the text doesn't say. */
export function readHeaders(text: string, start: string | null = null): Reading {
	const source = text.trim();
	if (/^\{/.test(source)) return fromRecording(source);
	if (text.length > PASTE_LIMIT) throw new ToolError('That’s too much text.', 'Paste only what the server sent before the page itself.');
	const bare = /^(["'`])(?=[a-z-]+[\s;])([\s\S]*)\1;?$/i.exec(source)?.[2] ?? source;
	const marked = source.split(/\r?\n/, 200).some((line) => headerOf(line) || STATUS.test(line) || SETTING.test(line) || KNOWN.has(line.trim().toLowerCase()) || /^\s*[<>*]/.test(line));
	if (!marked && bare.slice(0, 20_000).split(';').some((part) => DIRECTIVE.test(part.trim()))) {
		const answer = { ...blank(), headers: [['Content-Security-Policy', bare.replace(/\s+/g, ' ')] as [string, string]] };
		return { answers: [answer], kind: 'policy', loaded: [] };
	}
	const answers = fromLines(source).slice(0, MOST);
	if (!answers.length) {
		const meta = metaPolicies(source);
		if (!meta.length) throw new ToolError(uiLabel('There are no headers in this text.'), uiLabel('Paste the whole answer, with lines such as “content-type: text/html”.'));
		return { answers: [{ ...blank(), meta }], kind: 'policy', loaded: [] };
	}
	// The command starts at http://, and its first answer says so. HTTP/2 and 3 only come with encryption, and what a browser shows mostly does.
	follow(answers, /^\s*HTTP\/1/i.test(source.replace(COLOURS, '')) ? start : (start?.replace(/^http:/, 'https:') ?? null));
	const policy = /^content-security-policy(?:-report-only)?$/i;
	return { answers, kind: answers.every((a) => a.headers.every(([name]) => policy.test(name))) ? 'policy' : 'answers', loaded: [] };
}

/** The answer that matters most: the page that people end up on. */
export function mainAnswer(answers: Answer[]): number {
	const last = answers.map(isRedirect).lastIndexOf(false);
	return last < 0 ? answers.length - 1 : last;
}

/**
 * The command that shows a site's headers. Without https:// it starts at http://, to show whether that leads to HTTPS.
 * It asks for the whole page, because some servers answer differently when they're only asked for the headers.
 */
export function commandFor(text: string, windows: boolean): { command: string; url: string } | null {
	const typed = text.trim();
	if (!typed || /\s/.test(typed)) return null;
	const full = /^https?:\/\//i.test(typed);
	const url = address(full ? typed : `http://${typed.replace(/^\/+/, '')}`);
	if (!url) return null;
	const { hostname, port, username, password } = new URL(url);
	// A word alone isn't an address yet, and a password doesn't belong in the history of a terminal.
	if (username || password || !(full || port || hostname === 'localhost' || /[.:]/.test(hostname))) return null;
	// Nothing in it may end the quotes or mean something to a shell.
	const safe = url.replace(/%(?![\da-f]{2})/gi, '%25').replace(/['"`$\\!]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
	return { url, command: windows ? `curl.exe -sSL -D - -o NUL "${safe}"` : `curl -sSL -D - -o /dev/null '${safe}'` };
}
