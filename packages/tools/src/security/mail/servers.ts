/** What servers on the way wrote into a mail: the route it took, and what they found out about its sender. */
import { all, companyOf, timeIn, withoutComments, type Header } from './headers';

// ── The route ─────────────────────────────────────────────────────

export interface Hop {
	/** The name that the sending side gave. Anybody can say any name here. */
	said: string;
	/** What the receiving side found out: the name that belongs to its address, and the address. */
	name: string;
	ip: string;
	/** The server that wrote this line. */
	by: string;
	/** ESMTPS, HTTPS and so on. */
	protocol: string;
	/** Undefined when the line doesn't tell. */
	encrypted?: boolean;
	tls: string;
	time: number | null;
	/** Milliseconds since the line before, which is the one below it in the mail. */
	took: number | null;
	/** Written by the mail provider of whoever received it, so the sender can't have made it up. */
	trusted: boolean;
}

const IPV4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*[a-z])/i;
const IPV6 = /(?<![\w:])(?:ipv6:)?((?:[\da-f]{0,4}:){2,7}(?:[\da-f]{0,4}|(?:\d{1,3}\.){3}\d{1,3}))(?:%\w+)?(?![\w:])/i;
/** No server writes that much. */
const LONGEST = 4000;
const addressIn = (text: string): string => IPV4.exec(text)?.[0] ?? IPV6.exec(text)?.[1]?.toLowerCase() ?? '';
/** Inside a company or one computer. */
export const isPrivate = (ip: string): boolean => /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[789]\d|1[01]\d|12[0-7])\.|::1$|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i.test(ip);
const HOST = /(?<![\w@.-])[a-z\d_](?:[\w-]*[a-z\d])?(?:\.[a-z\d_](?:[\w-]*[a-z\d])?)+\.?(?![\w@])/i;
const isHost = (text: string) => new RegExp(`^${HOST.source}$`, 'i').test(text) && !/^[\d.]+$/.test(text);
/** A name that means something outside of one company. */
const isPublic = (text: string) => isHost(text) && !/\.(?:local|localdomain|internal|lan|corp|home|intranet|private|arpa|domain)\.?$/i.test(text);

function hopIn(line: string): Omit<Hop, 'took' | 'trusted'> {
	const value = line.length > LONGEST ? `${line.slice(0, LONGEST)};${line.slice(-100)}` : line;
	const semicolon = value.lastIndexOf(';');
	const time = timeIn(semicolon < 0 ? value : value.slice(semicolon + 1)) ?? timeIn(value);
	const own = semicolon < 0 ? value : value.slice(0, semicolon);
	// "from" and "by" are words of their own outside of brackets.
	const { text } = withoutComments(own.replace(/\((?=(?:from|helo)\b)/gi, '( '));
	const part = (word: string) => new RegExp(`(?:^|\\s)${word}\\s+(.+?)(?=\\s(?:from|by|via|with|id|for)\\s|$)`, 'i').exec(text)?.[1] ?? '';
	/** The same place in the line with its comments, which have what the server found out. */
	const between = (word: string) => new RegExp(`(?:^|\\s)${word}\\s+([\\s\\S]*?)(?=\\s(?:by|via|with|id|for)\\s+(?![^()]*\\))|$)`, 'i').exec(own)?.[1] ?? '';
	const source = between('from');
	const said = (part('from').split(/\s/)[0] ?? '').replace(/^(?:by|via|with|id|for)$/i, '');
	const inside = withoutComments(source).comments.join(' ');
	const helo = /\bhelo[= ]+([^\s()]+)/i.exec(inside)?.[1] ?? '';
	const name = HOST.exec(inside.replace(/\bhelo[= ]+[^\s()]+/gi, '').replace(/\S+@\S+/g, '').replace(IPV4, ''))?.[0] ?? '';
	const protocol = part('with').split(/\s/)[0] ?? '';
	const tls = /\b(?:TLS|SSL)[ _]?v?\d(?:[._]\d)?/i.exec(own)?.[0] ?? '';
	const ip = addressIn(inside) || addressIn(source);
	const secured = /^(?:utf8)?(?:e?smtp|lmtp)sa?$|^https$|\/tls/i.test(protocol) || tls !== '' || /\bwith\s+\S*(?:cipher|tls)/i.test(own);
	return {
		said: (isHost(helo) && !isHost(said) ? helo : said).replace(/^\[|\]$/g, ''),
		name: isHost(name) && !/\.\d+$/.test(name) ? name.replace(/\.$/, '') : '',
		ip,
		by: part('by').split(/\s/)[0]!.replace(/[;,]$/, ''),
		protocol: /smtp|lmtp|http|mapi/i.test(protocol) && !isHost(protocol) ? protocol.split('/')[0]! : '',
		encrypted: secured || (/^(?:utf8)?e?smtpa?$/i.test(protocol) ? false : undefined),
		tls: tls.replace(/^(TLS|SSL)[ _]?v?(\d)[._]?(\d)?$/i, (_, kind: string, major: string, minor?: string) => `${kind.toUpperCase()} ${major}${minor ? `.${minor}` : ''}`),
		time
	};
}

/** From the first server to the last, which is the other way round in a mail. */
export function routeOf(headers: readonly Header[]): Hop[] {
	const hops = all(headers, 'received').slice(0, 200).map(({ value }) => hopIn(value));
	// The top lines are from the provider of the one who got it. Below the line where somebody else hands it over, all can be made up.
	let provider = '';
	let trusted = true;
	const marked = hops.map((hop): Hop => {
		const own = { ...hop, took: null, trusted };
		if (!trusted) return own;
		if (isPublic(hop.by)) {
			provider ||= companyOf(hop.by);
			if (companyOf(hop.by) !== provider) own.trusted = trusted = false;
		}
		if (hop.ip && !isPrivate(hop.ip) && ![hop.name, hop.said].some((name) => provider && isHost(name) && companyOf(name) === provider)) trusted = false;
		return own;
	}).filter(({ by, said, ip }) => by || said || ip).reverse();
	let before: number | null = null;
	for (const hop of marked) {
		if (hop.time === null) continue;
		if (before !== null) hop.took = hop.time - before;
		before = hop.time;
	}
	return marked;
}

/** The line in which another computer handed the mail over to the provider: the last thing that a sender can't make up. */
export const handover = (hops: readonly Hop[]): Hop | undefined => hops.find(({ trusted, ip }) => trusted && ip !== '' && !isPrivate(ip));
/** Whose servers received it. Gmail writes only its address into the last line, and its name into the one before. */
export const providerIn = (hops: readonly Hop[]): string => companyOf(hops.filter(({ by, trusted }) => trusted && isPublic(by)).at(-1)?.by ?? '');

// ── What they found out ───────────────────────────────────────────

export interface Result {
	/** spf, dkim, dmarc, arc, compauth and others. */
	method: string;
	/** pass, fail, none and so on. */
	result: string;
	/** The server that says so. Empty when the line doesn't tell. */
	by: string;
	/** What was checked, such as header.d or smtp.mailfrom. */
	facts: Record<string, string>;
	comment: string;
	/** Number of the server on the way, when it's from a chain of them (ARC). */
	link?: number;
	/** Written by the provider of whoever received it. */
	trusted: boolean;
}

/** Authentication-Results and the like: a server's name, and then method=result with what it looked at. */
function resultsIn(line: string, link?: number): Omit<Result, 'trusted'>[] {
	const value = line.slice(0, 5 * LONGEST);
	// A semicolon in a comment separates nothing.
	const parts: string[] = [];
	let depth = 0;
	let own = '';
	for (const c of value) {
		if (c === '(') depth++;
		else if (c === ')') depth = Math.max(0, depth - 1);
		if (c === ';' && !depth) {
			parts.push(own);
			own = '';
		} else own += c;
	}
	parts.push(own);
	// Microsoft leaves the server's name out.
	let by = '';
	const list = parts.map((part) => part.trim()).filter(Boolean);
	if (list[0] && /^i=\d+$/.test(list[0])) list.shift();
	if (list[0] && !/^[\w-]+(?:\/\d+)?\s*=/.test(list[0])) by = list.shift()!.split(/[\s/]/)[0]!;
	return list.flatMap((part) => {
		const { text, comments } = withoutComments(part);
		const [, method, result, rest = ''] = /^([\w-]+)(?:\/\d+)?\s*=\s*"?([\w-]+)"?\s*(.*)$/.exec(text) ?? [];
		if (!method || !result) return [];
		const facts: Record<string, string> = {};
		for (const [, key, quoted, plain] of rest.matchAll(/([\w.-]+)\s*=\s*(?:"([^"]*)"|([^\s;]+))/g)) facts[key!.toLowerCase()] ??= (quoted ?? plain ?? '').replace(/;$/, '');
		// Yahoo says success, and some say how hard it failed.
		const plain = result.toLowerCase().replace(/^success$/, 'pass').replace(/^hardfail$/, 'fail');
		return [{ method: method.toLowerCase(), result: plain, by: by.toLowerCase(), facts, comment: comments.join(' ').slice(0, 300), ...(link === undefined ? {} : { link }) }];
	});
}

/** Received-SPF: one result, in an older form. */
function spfIn(value: string): Omit<Result, 'trusted'>[] {
	const { text, comments } = withoutComments(value.slice(0, LONGEST));
	const result = /^[\w-]+/.exec(text)?.[0].toLowerCase();
	if (!result) return [];
	const facts: Record<string, string> = {};
	for (const [, key, quoted, plain] of text.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|([^\s;]+))/g)) facts[key!.toLowerCase()] ??= quoted ?? plain ?? '';
	const by = facts.receiver ?? /^([\w.-]+):/.exec(comments[0] ?? '')?.[1] ?? '';
	// Gmail names the sender only in its comment.
	const sender = facts['envelope-from'] ?? /\bdomain of (?:transitioning )?([^\s()]+)/i.exec(comments[0] ?? '')?.[1] ?? '';
	return [{ method: 'spf', result: result.replace(/^hardfail$/, 'fail'), by: by.toLowerCase(), facts: { 'smtp.mailfrom': sender.replace(/^<|>$/g, ''), 'smtp.helo': facts.helo ?? '', 'client-ip': facts['client-ip'] ?? '' }, comment: (comments[0] ?? '').slice(0, 300) }];
}

/**
 * All results, the newest first. A sender can write such lines too, so only those count that the provider wrote. It puts them
 * above the line in which it took the mail over.
 */
export function resultsOf(headers: readonly Header[], hops: readonly Hop[]): Result[] {
	const provider = providerIn(hops);
	const lines = all(headers, 'received');
	const last = handover(hops) ?? hops.find(({ trusted }) => trusted);
	// The provider writes its results above the line in which it took the mail over, or right below it.
	const taken = lines.findIndex(({ value }) => last !== undefined && hopIn(value).time === last.time && hopIn(value).by === last.by);
	const border = headers.indexOf(lines[taken + 1] ?? headers.at(-1)!);
	return headers.flatMap(({ name, value }, i): Result[] => {
		const kind = name.toLowerCase();
		const link = /^arc-/.test(kind) ? Number(/\bi=(\d+)/.exec(value)?.[1] ?? 0) : undefined;
		const list = kind === 'received-spf' ? spfIn(value) : /^(?:arc-|x-original-)?authentication-results(?:-original)?$/.test(kind) ? resultsIn(value, link) : [];
		const moved = /original/.test(kind);
		return list.map((own) => ({ ...own, trusted: !moved && i <= border && (!provider || !isPublic(own.by) || companyOf(own.by) === provider) }));
	});
}
