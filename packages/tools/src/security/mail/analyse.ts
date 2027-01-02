/** Who really sent a mail, as far as its headers can tell: what the servers found out, in plain words, and what doesn't fit. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { loadPostalMime, type Person } from '../../lib/email';
import { isSameText, signaturesIn, type Signature } from './dkim';
import { UNSEEN } from '../unseen';
import { all, domainOf, first, organisation, sameOwner, timeIn, type Mail } from './headers';
import { handover, isPrivate, MOST_HOPS, providerIn, resultsOf, routeOf, type Hop, type Result } from './servers';
import { scoresIn, type Score } from './spam';

export interface Party {
	role: 'from' | 'sender' | 'reply' | 'return' | 'signed';
	text: string;
	domain: string;
	/** Belongs to the same owner as the address in From. */
	fits: boolean;
}
/** Whether the receiving provider's checks say that it's from the domain in From. */
export type State = 'confirmed' | 'other' | 'failed' | 'unknown';
export interface Row {
	method: string;
	result: string;
	good: boolean | null;
	text: UiMessage;
	by: string;
	/** What else the line says, as it's written there. */
	facts: string;
}
export interface Sign {
	id: 'two' | 'reply' | 'name' | 'letters' | 'claims' | 'clock' | 'part' | 'loose' | 'twice' | 'changed' | 'spam' | 'unseen';
	text: UiMessage;
}
export interface Analysis {
	subject: string;
	date: string;
	parties: Party[];
	domain: string;
	state: State;
	/** Unknown, because the provider's results stand where the sender could have written them. */
	unsure: boolean;
	/** Who sent it instead. */
	other: string;
	/** Anybody can get an address there. */
	free: boolean;
	provider: string;
	handed: Hop | null;
	hops: Hop[];
	rows: Row[];
	/** Results that somebody else wrote. */
	claims: Row[];
	signatures: Signature[];
	/** For each of them, whether the text is still the one that was signed. Null when that can't be told. */
	same: (boolean | null)[];
	/** The text is here as well, and not only the headers. */
	whole: boolean;
	/** From the clipboard, so a part of it can be missing. */
	pasted: boolean;
	scores: Score[];
	signs: Sign[];
	headers: { name: string; value: string }[];
}

const FREE = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|rocketmail|rediffmail|icloud|me|mac|aol|proton|protonmail|zoho|zohomail|gmx|mail|yandex|qq|163|126|web|tutanota|fastmail|hey)\.(?:com|net|org|me|de|ru|in|co\.in|co\.uk|fr|it|es|ca|com\.br)$/;
/** More time than clocks differ by. */
const MINUTE = 60_000;

const PASSED = /^(?:pass|bestguesspass)$/;

/** The domain that a result is about. */
const subjectOf = ({ method, facts }: Result): string => {
	const own = method === 'dkim' ? facts['header.d'] || facts['header.i'] : method === 'spf' ? facts['smtp.mailfrom'] || facts['smtp.mail'] || facts['smtp.helo'] : facts['header.from'];
	return (domainOf(own ?? '') || (own ?? '')).replace(/^@/, '').toLowerCase();
};

function textOf(result: Result, domain: string): UiMessage {
	const { method } = result;
	const about = subjectOf(result) || (method === 'dmarc' && domain) || '?';
	const own = result.result;
	const unclear = uiLabel('This couldn’t be checked.');
	if (method === 'spf') {
		if (own === 'pass') return phrase('The owner of {domain} lets this server send mail.', { domain: about });
		if (own === 'fail') return phrase('The owner of {domain} doesn’t let this server send mail.', { domain: about });
		if (own === 'softfail') return phrase('This server probably shouldn’t send mail for {domain}.', { domain: about });
		return own === 'none' || own === 'neutral' ? phrase('The owner of {domain} doesn’t say which servers may send mail.', { domain: about }) : unclear;
	}
	if (method === 'dkim') {
		if (own === 'pass') return phrase('The signature of {domain} fits.', { domain: about });
		if (own === 'fail') return phrase('The signature of {domain} doesn’t fit. The mail was changed on the way, or the signature is made up.', { domain: about });
		return own === 'none' ? uiLabel('The mail isn’t signed.') : unclear;
	}
	if (method === 'dmarc') {
		if (PASSED.test(own)) return phrase('The server or the signature belongs to {domain}, the sender in From.', { domain: about });
		if (own === 'fail') return phrase('Neither the server nor the signature belongs to {domain}, the sender in From.', { domain: about });
		return own === 'none' ? phrase('The owner of {domain} has no rule about fake senders.', { domain: about }) : unclear;
	}
	if (method === 'arc') {
		if (own === 'pass') return uiLabel('A server that passed it on confirms what it was like before.');
		return own === 'none' ? uiLabel('No server that passed it on has confirmed anything.') : uiLabel('The confirmations of the servers that passed it on don’t fit.');
	}
	if (method === 'compauth') return own === 'fail' ? uiLabel('Microsoft doesn’t trust the sender.') : PASSED.test(own) ? uiLabel('Microsoft found nothing wrong with the sender.') : unclear;
	return '';
}

const METHODS = ['spf', 'dkim', 'dmarc', 'arc', 'compauth'];
const rowOf = (result: Result, domain: string): Row => ({
	method: result.method, result: result.result, good: PASSED.test(result.result) ? true : /fail$/.test(result.result) ? false : null, text: textOf(result, domain), by: result.by,
	facts: [...Object.entries(result.facts).filter(([, value]) => value).map(([name, value]) => `${name}=${value}`), result.comment && `(${result.comment})`].filter(Boolean).join(' ').slice(0, 1000)
});
/** Servers say the same in several lines: for themselves, in an older form, and for those who get it next. */
function unique(results: readonly Result[], domain: string): Row[] {
	const rows = new Map<string, Row>();
	for (const result of results) {
		if (!METHODS.includes(result.method) || rows.size >= 50) continue;
		const key = [result.method, result.result, subjectOf(result)].join(' ');
		if (!rows.has(key)) rows.set(key, rowOf(result, domain));
	}
	return [...rows.values()].sort((a, b) => METHODS.indexOf(a.method) - METHODS.indexOf(b.method));
}

/** Other letters than a to z, which can look like them. Some names are written in code because of them. */
const isOdd = (domain: string) => /(?:^|\.)xn--|[^\x00-\x7f]/.test(domain);
/** Nobody signs a mail more often, and each check goes through the whole text. */
const MOST_SIGNATURES = 20;
/** What people see of a mail. Each of them should be there only once. */
const SEEN = ['Subject', 'Date', 'To', 'Reply-To'];

/** `isPasted`: from the clipboard, where a part of the text is easily lost. */
export async function analyse(mail: Mail, isPasted = false): Promise<Analysis> {
	const { headers } = mail;
	const { addressParser, decodeWords } = await loadPostalMime();
	const words = (text: string) => {
		try {
			return decodeWords(text).replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
		} catch {
			return text;
		}
	};
	const people = (name: string): Person[] => all(headers, name).slice(0, 20).flatMap(({ value }) => addressParser(value.slice(0, 20_000)).flatMap((entry) => entry.group ?? [entry])).map(({ name: own = '', address = '' }) => {
		// An address in front of the real one, without quotes, leaves no address at all.
		const [, before, real] = (!address && /^([\s\S]*)<([^<>\s]+@[^<>\s]+)>\s*$/.exec(own.slice(0, 2000))) || [];
		return { name: words(before?.trim() ?? own), address: real ?? address };
	}).filter((person) => person.name || person.address);
	const line = ({ name, address }: Person) => (name && address ? `${name} <${address}>` : name || address);

	const from = people('from');
	const domain = domainOf(from[0]?.address ?? '');
	const hops = routeOf(headers);
	const results = resultsOf(headers, hops);
	const trusted = results.filter((result) => result.trusted);
	const every = signaturesIn(headers);
	const signatures = every.slice(0, MOST_SIGNATURES);
	const same: (boolean | null)[] = [];
	for (const signature of signatures) same.push(await isSameText(mail, signature));
	const scores = scoresIn(headers);

	const parties: Party[] = [];
	const add = (role: Party['role'], text: string, own: string) => {
		if (text && !parties.some((other) => other.role === role && other.domain === own)) parties.push({ role, text, domain: own, fits: role === 'from' || sameOwner(own, domain) });
	};
	for (const person of from) add('from', line(person), domainOf(person.address));
	for (const person of people('sender')) if (person.address.toLowerCase() !== from[0]?.address.toLowerCase()) add('sender', line(person), domainOf(person.address));
	const replies = people('reply-to');
	for (const person of replies) add('reply', line(person), domainOf(person.address));
	const back = first(headers, 'return-path').replace(/^<|>$/g, '');
	add('return', back, domainOf(back));
	for (const { arc, domain: own } of signatures) if (!arc) add('signed', own, own);

	// What the provider found out. A pass only counts for the domain that it's about.
	const passes = trusted.filter(({ method, result }) => (method === 'spf' || method === 'dkim') && PASSED.test(result));
	const dmarc = trusted.find(({ method }) => method === 'dmarc')?.result;
	const fits = passes.some((result) => sameOwner(subjectOf(result), domain));
	// The newest result is about the whole mail. A mailing list changes it, and then only the sign of somebody else fits. When the
	// provider says that nothing fits, it knows better.
	const isSure = dmarc && PASSED.test(dmarc) ? true : !/fail$/.test(dmarc ?? '') && fits;
	const state: State = !domain || !trusted.some(({ method }) => ['spf', 'dkim', 'dmarc'].includes(method)) ? 'unknown' : isSure ? 'confirmed' : passes.length ? 'other' : 'failed';
	const other = state === 'other' ? organisation(subjectOf(passes.find(({ method }) => method === 'dkim') ?? passes[0]!)) : '';

	const signs: Sign[] = [];
	const sign = (when: unknown, id: Sign['id'], text: () => UiMessage) => {
		if (when) signs.push({ id, text: text() });
	};
	const away = replies.map(({ address }) => domainOf(address)).find((own) => own && !sameOwner(own, domain));
	const inName = from.map(({ name, address }) => {
		const own = /[^\s<>"'()@]{1,64}@[^\s<>"'()@]{1,250}\.[a-z]{2,}/i.exec(name.slice(0, 500))?.[0];
		return own?.toLowerCase() === address.toLowerCase() ? undefined : own;
	}).find(Boolean);
	const odd = parties.find((party) => isOdd(party.domain));
	sign(all(headers, 'from').length > 1 || from.length > 1, 'two', () => uiLabel('It has more than one sender in From. Mail apps may show only one of them.'));
	sign(away && domain, 'reply', () => phrase('Answers don’t go to {domain}, but to {other}.', { domain, other: away! }));
	sign(inName, 'name', () => phrase('The sender’s name has another address in it: {address}', { address: inName! }));
	sign(odd, 'letters', () => phrase('{domain} has letters that can look like others.', { domain: odd!.domain }));
	const untrusted = results.filter((result) => !result.trusted);
	const claims = unique(untrusted, domain);
	sign(state !== 'confirmed' && untrusted.some(({ result, link, doubtful }) => link === undefined && !doubtful && PASSED.test(result)), 'claims', () => uiLabel('It brought results of its own that say all is well. Anybody can write such lines.'));
	const back2 = hops.find(({ took }) => took !== null && took < -5 * MINUTE);
	const began = timeIn(first(headers, 'date'));
	const start = hops.find(({ time }) => time !== null)?.time;
	sign(back2 || (began !== null && start && began - start > 24 * 60 * MINUTE), 'clock', () => uiLabel('The times don’t fit together. A clock is wrong, or somebody made lines up.'));
	const changed = signatures.find(({ arc }, i) => !arc && same[i] === false);
	sign(changed && !isPasted, 'changed', () => phrase('The text was changed after {domain} signed it. Mailing lists do that, too.', { domain: changed!.domain }));
	const own = signatures.filter(({ arc }) => !arc);
	sign(own.length && own.every(({ covers }) => !covers.includes('from')), 'loose', () => uiLabel('Its signature doesn’t cover the sender in From.'));
	sign(own.some(({ length }) => length !== null), 'part', () => uiLabel('Its signature covers only the start of the text. The rest can be from anybody.'));
	// A signature covers the last of them, and mail apps show the first.
	const twice = SEEN.find((name) => all(headers, name.toLowerCase()).length > 1);
	sign(twice, 'twice', () => phrase('It has more than one line “{name}”. Mail apps may show one that nobody signed.', { name: twice! }));
	const caught = scores.find(({ spam }) => spam);
	sign(caught, 'spam', () => phrase('{name} takes it for spam or fraud.', { name: caught!.name }));
	sign(mail.cut || every.length > MOST_SIGNATURES || all(headers, 'received').length > MOST_HOPS, 'unseen', () => UNSEEN);

	return {
		subject: words(first(headers, 'subject')), date: first(headers, 'date'), parties, domain, state, unsure: state === 'unknown' && results.some(({ doubtful }) => doubtful) && hops.length > 0, other, free: FREE.test(domain), provider: providerIn(hops), handed: handover(hops) ?? null, hops,
		rows: unique(trusted, domain), claims, signatures, same, whole: mail.body !== null, pasted: isPasted, scores, signs, headers: headers.map(({ name, value }) => ({ name, value: words(value) }))
	};
}

/** What's worth saying about a server on the way: unencrypted over the internet, not inside one company. */
export const isOpen = ({ encrypted, ip }: Hop): boolean => encrypted === false && ip !== '' && !isPrivate(ip);
