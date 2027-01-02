/** The formats that web servers and SSH write, and how to tell them apart. */

/** One request to a web server. The same object is filled again for each line. */
export interface Hit {
	kind: 'web';
	/** As the server wrote it: its own clock, in milliseconds since 1970. */
	time: number;
	from: string;
	user: string;
	host: string;
	method: string;
	/** With everything behind the question mark. */
	path: string;
	status: number;
	/** -1 when the log doesn't say. */
	size: number;
	agent: string;
}
/** Something that the SSH server said. */
export interface Said {
	kind: 'ssh';
	time: number;
	server: string;
	message: string;
}
export type Line = Hit | Said;
/** What a line is: none of this format, one without anything for us, or one that was read. */
export const NOT = 0;
export const OTHER = 1;
export const READ = 2;
export type Read = (text: string, from: number, to: number) => number;

export interface Format {
	id: 'combined' | 'json' | 'w3c' | 'syslog' | 'journal';
	name: string;
	read: Read;
}

const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const digit = (text: string, at: number) => text.charCodeAt(at) - 48;
const pair = (text: string, at: number) => digit(text, at) * 10 + digit(text, at + 1);

/** Everything that was read last. A reader fills one of them and says which. */
export class Reader {
	readonly hit: Hit = { kind: 'web', time: 0, from: '', user: '', host: '', method: '', path: '', status: 0, size: 0, agent: '' };
	readonly said: Said = { kind: 'ssh', time: 0, server: '', message: '' };
	line: Line = this.hit;
	/** Logs of Linux leave out the year. `year` is the one their first line is from. */
	constructor(private year: number) {}

	readonly formats: Format[] = [
		{ id: 'combined', name: 'Apache / Nginx', read: (text, from, to) => this.combined(text, from, to) },
		{ id: 'w3c', name: 'IIS (W3C)', read: (text, from, to) => this.w3c(text, from, to) },
		{ id: 'journal', name: 'journalctl (JSON)', read: (text, from, to) => this.journal(text, from, to) },
		{ id: 'json', name: 'JSON', read: (text, from, to) => this.json(text, from, to) },
		{ id: 'syslog', name: 'SSH (syslog)', read: (text, from, to) => this.syslog(text, from, to) }
	];

	// ── Apache and Nginx ──────────────────────────────────────────

	private minute = '';
	private minuteTime = 0;
	/** 02/Jan/2026:12:00:01 +0100. Most lines are from the same minute as the one before. */
	private clf(text: string, at: number): number {
		const minute = text.slice(at, at + 17);
		if (minute !== this.minute) {
			const month = MONTHS[text.slice(at + 3, at + 6)];
			const year = Number(text.slice(at + 7, at + 11));
			if (month === undefined || text[at + 2] !== '/' || text[at + 11] !== ':' || !year) return NaN;
			this.minute = minute;
			this.minuteTime = Date.UTC(year, month, pair(text, at), pair(text, at + 12), pair(text, at + 15));
		}
		return this.minuteTime + pair(text, at + 18) * 1000;
	}
	private combined(text: string, from: number, to: number): number {
		// Strangers can sign in as "[", but a quote in a name is written with a backslash or as a number.
		const found = CLOCK.exec(text.slice(from, Math.min(to, from + 660)));
		if (!found) return NOT;
		const open = from + found.index;
		const quote = open + found[0].length - 1;
		const time = this.clf(text, open + 1);
		if (!Number.isFinite(time)) return NOT;
		const end = this.closing(text, quote, to);
		if (end < 0) return NOT;
		// status and size
		let p = end + 1;
		while (text[p] === ' ') p++;
		const status = Number(text.slice(p, p + 3));
		if (!(status >= 100 && status < 1000)) return NOT;
		p += 4;
		let size = text[p] === '-' ? 0 : -1;
		for (let c = text.charCodeAt(p); p < to && c >= 48 && c <= 57; c = text.charCodeAt(++p)) size = Math.max(0, size) * 10 + c - 48;
		// "referrer" "browser"
		let agent = '';
		const first = text.indexOf('"', p);
		if (first >= 0 && first < to) {
			const second = this.closing(text, first, to);
			const third = second < 0 ? -1 : text.indexOf('"', second + 1);
			if (third >= 0 && third < to) {
				const last = this.closing(text, third, to);
				if (last > 0) agent = text.slice(third + 1, last);
			}
		}
		const { hit } = this;
		const words = text.slice(from, open).trim().split(' ');
		// Some servers put the name of the site in front.
		const site = words.length > 3 && !ADDRESS.test(words[0]!) && ADDRESS.test(words[1]!) ? words.shift()! : '';
		hit.host = site.replace(/:\d+$/, '');
		hit.from = words[0] ?? '';
		hit.user = words[2] && words[2] !== '-' ? words.slice(2).join(' ') : '';
		this.request(text.slice(quote + 1, end));
		hit.time = time;
		hit.status = status;
		hit.size = size;
		hit.agent = agent === '-' ? '' : agent;
		this.line = hit;
		return READ;
	}
	/** Where the quote ends that starts at `at`. Inside, quotes have a backslash in front. */
	private closing(text: string, at: number, to: number): number {
		let end = at;
		do {
			end = text.indexOf('"', end + 1);
			if (end < 0 || end >= to) return -1;
		} while (this.escaped(text, end));
		return end;
	}
	private escaped(text: string, at: number): boolean {
		let n = 0;
		while (text.charCodeAt(at - 1 - n) === 92) n++;
		return n % 2 === 1;
	}
	private request(text: string): void {
		const { hit } = this;
		const space = text.indexOf(' ');
		if (space < 1 || space > 20 || !/^[A-Z][A-Z_-]*$/.test(text.slice(0, space))) {
			// Not HTTP, such as a browser that tries HTTPS on the wrong port.
			hit.method = '';
			hit.path = text === '-' ? '' : text;
			return;
		}
		const last = text.lastIndexOf(' ');
		hit.method = text.slice(0, space);
		hit.path = last > space && text.startsWith('HTTP/', last + 1) ? text.slice(space + 1, last) : text.slice(space + 1);
	}

	// ── IIS and others that say first what their columns are ───────

	private columns: Record<string, number> = {};
	private w3c(text: string, from: number, to: number): number {
		if (text.charCodeAt(from) === 35) {
			const line = text.slice(from, to);
			if (!/^#(?:Fields|Software|Version|Date|Start-Date|End-Date|Remark):/i.test(line)) return NOT;
			if (/^#Fields:/i.test(line)) {
				this.columns = {};
				line
					.slice(8)
					.trim()
					.split(/\s+/)
					.forEach((name, i) => (this.columns[name.toLowerCase()] = i));
			}
			return OTHER;
		}
		const { columns, hit } = this;
		const status = columns['sc-status'];
		if (status === undefined) return NOT;
		const line = text.slice(from, to);
		const values = line.includes('\t') ? line.split('\t') : line.split(' ');
		const value = (...names: string[]) => {
			for (const name of names) {
				const i = columns[name];
				const found = i === undefined ? '' : (values[i] ?? '');
				if (found && found !== '-') return found;
			}
			return '';
		};
		const time = Date.parse(`${value('date')}T${value('time')}Z`);
		hit.status = Number(values[status]);
		if (!Number.isFinite(time) || !(hit.status >= 0 && hit.status < 1000)) return NOT;
		hit.time = time;
		hit.from = value('c-ip', 'x-forwarded-for');
		hit.user = value('cs-username');
		hit.host = value('cs-host', 'x-host-header', 's-sitename', 'cs(host)');
		hit.method = value('cs-method');
		const query = value('cs-uri-query');
		hit.path = value('cs-uri-stem', 'cs-uri') + (query ? `?${query}` : '');
		hit.size = sizeOf(value('sc-bytes'));
		hit.agent = value('cs(user-agent)').replace(/\+/g, ' ');
		if (/%20/.test(hit.agent)) hit.agent = hit.agent.replace(/%20/g, ' ').replace(/%2520/g, ' ');
		this.line = hit;
		return READ;
	}

	// ── JSON ──────────────────────────────────────────────────────

	private object(text: string, from: number, to: number): Record<string, unknown> | undefined {
		if (text.charCodeAt(from) !== 123) return undefined;
		try {
			const value: unknown = JSON.parse(text.slice(from, to));
			return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
		} catch {
			return undefined;
		}
	}
	private json(text: string, from: number, to: number): number {
		const all = this.object(text, from, to);
		if (!all) return NOT;
		// Docker wraps each line of a program.
		if (typeof all.log === 'string' && typeof all.stream === 'string') {
			const inner = all.log.trimEnd();
			for (const read of ['combined', 'json', 'syslog'] as const) {
				const what = inner.startsWith('{') === (read === 'json') ? this[read](inner, 0, inner.length) : NOT;
				if (what) return what;
			}
			return OTHER;
		}
		const inside = all.request && typeof all.request === 'object' ? (all.request as Record<string, unknown>) : {};
		const pick = (...names: string[]): unknown => {
			for (const name of names) {
				const value = all[name] ?? inside[name];
				if (value !== undefined && value !== null && value !== '' && value !== '-') return value;
			}
			return undefined;
		};
		const word = (...names: string[]) => {
			const value = pick(...names);
			return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
		};
		const { hit } = this;
		hit.status = Number(word('status', 'sc_status', 'DownstreamStatus', 'statusCode', 'status_code', 'response_code', 'http_status', 'response', 'responseCode', 'code'));
		const path = word('request_uri', 'uri', 'RequestPath', 'url', 'path', 'requestUrl', 'target', 'cs_uri_stem');
		const line = typeof all.request === 'string' ? all.request : word('request_line', 'RequestLine');
		if (!(hit.status >= 0 && hit.status < 1000) || (!path && !line)) return OTHER;
		if (line) this.request(line);
		else {
			hit.method = word('method', 'request_method', 'RequestMethod', 'requestMethod', 'http_method', 'verb').toUpperCase();
			hit.path = path.replace(/^https?:\/\/[^/]*/i, '') || '/';
		}
		const time = pick('time_iso8601', 'time_local', '@timestamp', 'timestamp', 'time', 'ts', 'StartUTC', 'StartLocal', 'msec', 'date', 'datetime');
		hit.time = timeOf(time);
		if (Number.isNaN(hit.time) && typeof time === 'string') hit.time = this.clf(time, 0);
		if (Number.isNaN(hit.time)) return NOT;
		hit.from = word('remote_addr', 'remote_ip', 'client_ip', 'ClientHost', 'clientip', 'ip', 'remoteIp', 'remoteAddr', 'c_ip', 'ClientAddr', 'remote', 'client', 'http_x_forwarded_for').replace(/^\[?(.*?)\]?:\d+$/, (all, address: string) => (address.includes(':') === all.startsWith('[') ? address : all));
		hit.user = word('remote_user', 'user_id', 'ClientUsername', 'user');
		hit.host = word('host', 'RequestHost', 'http_host', 'server_name', 'vhost');
		hit.size = sizeOf(word('body_bytes_sent', 'bytes_sent', 'size', 'bytes', 'DownstreamContentSize', 'responseSize', 'response_size'));
		const headers = inside.headers && typeof inside.headers === 'object' ? (inside.headers as Record<string, unknown>) : {};
		const agent = pick('http_user_agent', 'user_agent', 'userAgent', 'agent', 'request_User-Agent', 'useragent') ?? headers['User-Agent'] ?? headers['user-agent'];
		hit.agent = Array.isArray(agent) ? String(agent[0]) : typeof agent === 'string' ? agent : '';
		this.line = hit;
		return READ;
	}

	// ── SSH ───────────────────────────────────────────────────────

	private journal(text: string, from: number, to: number): number {
		const all = this.object(text, from, to);
		if (!all || !('__REALTIME_TIMESTAMP' in all)) return NOT;
		const program = String(all.SYSLOG_IDENTIFIER ?? all._COMM ?? '');
		// A message with odd letters in it is a list of bytes.
		const message = Array.isArray(all.MESSAGE) ? new TextDecoder().decode(Uint8Array.from(all.MESSAGE as number[])) : all.MESSAGE;
		if (!SSH.test(program) || typeof message !== 'string') return OTHER;
		const { said } = this;
		said.time = Number(all.__REALTIME_TIMESTAMP) / 1000;
		if (!Number.isFinite(said.time)) return NOT;
		said.server = String(all._HOSTNAME ?? '');
		said.message = message;
		this.line = said;
		return READ;
	}
	private lastMonth = -1;
	private syslog(text: string, from: number, to: number): number {
		// An optional <number> for how important it is, which syslog servers write.
		if (text.charCodeAt(from) === 60) {
			const end = text.indexOf('>', from);
			if (end > 0 && end < from + 6) from = end + 1;
		}
		let time: number;
		let p: number;
		const month = MONTHS[text.slice(from, from + 3)];
		if (month !== undefined && text[from + 3] === ' ') {
			// Jan  2 12:00:01, and sometimes with a year.
			const match = /^(\d?\d) (?:(\d{4}) )?(\d\d):(\d\d):(\d\d)(?:\.\d+)? (?:(\d{4}) )?/.exec(text.slice(from + 4, from + 40).trimStart());
			if (!match) return NOT;
			if (this.lastMonth === 11 && month === 0) this.year++;
			this.lastMonth = month;
			time = Date.UTC(Number(match[2] ?? match[6] ?? this.year), month, Number(match[1]), Number(match[3]), Number(match[4]), Number(match[5]));
			p = text.indexOf(match[0], from + 4) + match[0].length;
		} else {
			const space = text.indexOf(' ', from);
			if (space < 0 || space > from + 40) return NOT;
			// 2026-01-02T12:00:01.123456+01:00, or seconds since 1970.
			const word = text.slice(from, space);
			const written = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)/.exec(word);
			time = written ? Date.parse(`${written[1]}Z`) : /^\d{9,11}\.\d+$/.test(word) ? Number(word) * 1000 : NaN;
			if (Number.isNaN(time)) return NOT;
			p = space + 1;
		}
		// server program[number]: message
		const space = text.indexOf(' ', p);
		const colon = text.indexOf(': ', p);
		if (space < 0 || space > to || colon < space || colon > to) return /^[\w.-]+ \S/.test(text.slice(p, p + 80)) ? OTHER : NOT;
		if (!SSH.test(text.slice(space + 1, space + 10))) return OTHER;
		const { said } = this;
		said.time = time;
		said.server = text.slice(p, space);
		said.message = text.slice(colon + 2, to);
		this.line = said;
		return READ;
	}
}

/** [02/Jan/2026:12:00:01 +0100] and the quote that the request starts with. */
const CLOCK = /\[\d\d\/\w{3}\/\d{4}:\d\d:\d\d:\d\d[^\]["]{0,20}\] {0,2}"/;
const sizeOf = (text: string): number => (/^\d{1,15}$/.test(text) ? Number(text) : -1);
/** OpenSSH, and the small one that routers have. */
const SSH = /^(?:sshd|dropbear)/;
const ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,}(?:\.\d+)*)$/i;

/** ISO times as the server's clock showed them, and numbers as seconds, milliseconds or more since 1970. */
function timeOf(value: unknown): number {
	if (typeof value === 'number' || (typeof value === 'string' && /^\d{9,19}(?:\.\d+)?$/.test(value))) {
		let n = Number(value);
		if (!Number.isFinite(n)) return NaN;
		while (n > 1e14) n /= 1000;
		return n < 1e11 ? n * 1000 : n;
	}
	if (typeof value !== 'string') return NaN;
	const written = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d(?:\.\d{1,3})?)/.exec(value);
	return written ? Date.parse(`${written[1]}T${written[2]}Z`) : NaN;
}

/** The format that fits most of these lines, or undefined when none fits half of them. */
export function detect(lines: string[], year: number): Format['id'] | undefined {
	let best: { id: Format['id']; count: number } | undefined;
	for (const { id } of new Reader(year).formats) {
		const reader = new Reader(year).formats.find((format) => format.id === id)!;
		let count = 0;
		for (const line of lines) {
			const what = reader.read(line, 0, line.length);
			// A line for somebody else counts a little, so that JSON of another program doesn't win against a better fit.
			count += what === READ ? 1 : what === OTHER ? 0.6 : 0;
		}
		if (count > (best?.count ?? 0)) best = { id, count };
	}
	return best && best.count >= lines.length * 0.3 ? best.id : undefined;
}
