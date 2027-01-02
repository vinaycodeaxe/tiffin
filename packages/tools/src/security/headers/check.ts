/**
 * Judges the headers of an answer: what's there, what's missing or weak, and what to send instead. It sees only what was
 * pasted, so it says what to improve and never that a site is safe.
 */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { ancestorsOf, checkPolicies, FRAMES, isAny, OPEN, policiesOf, repeatedNonce, UNUSED, withFrames, type Policy, type PolicyNote } from './csp';
import { address, isPage, isRedirect, joined, values, type Answer } from './read';

export type State = 'missing' | 'weak' | 'old' | 'shown' | 'good' | 'info';
export interface Check {
	id: string;
	/** The header or the cookie. */
	name: string;
	cookie?: true;
	state: State;
	/** 3: do this first. 2: then this. 1: when there's time. 0: nothing to do. */
	weight: number;
	values: string[];
	/** What it's for. */
	why: UiMessage;
	notes: UiMessage[];
	/** The line to send instead. */
	better?: string;
	/** What can go wrong with that. */
	care?: UiMessage;
	/** Where well-known software sets it. */
	fix?: { where: string; code: string };
}
export interface Report {
	checks: Check[];
	policies: Policy[];
	policyNotes: PolicyNote[];
}

const DAY = 86_400;
const IGNORED = uiLabel('Browsers don’t know this value and ignore it.');
const PLAIN = uiLabel('Without encryption, anybody on the same network can read and change the page.');
/** HTTP/2 writes every name in small letters. In settings and on screen they have their usual form. */
const SPECIAL = ['X-XSS-Protection', 'P3P', 'X-UA-Compatible', 'X-AspNet-Version', 'X-AspNetMvc-Version', 'Expect-CT', 'X-WebKit-CSP', 'X-CMS'];
export const usualName = (name: string) => SPECIAL.find((n) => n.toLowerCase() === name.toLowerCase()) ?? name.toLowerCase().replace(/(?:^|-)[a-z]/g, (c) => c.toUpperCase());
const number = (text: string) => Number(/^"?(\d{1,15})"?$/.exec(text.trim())?.[1] ?? NaN);
const finish = (check: Omit<Check, 'state' | 'notes' | 'weight'> & { notes?: UiMessage[] }, state: State, weight: number): Check => ({ ...check, notes: check.notes ?? [], state, weight });

// ── The way to the page ─────────────────────────────────────────────

/** Whether http:// leads to https://. Only an answer from an http:// address says so. */
function encryption(answers: Answer[]): Check[] {
	const checks: Check[] = [];
	const plain = answers.findIndex((a) => a.url?.startsWith('http:') && !/^http:\/\/(?:localhost|127\.|\[::1\])/.test(a.url));
	if (plain >= 0) {
		// The way there can have several steps.
		const end = answers.findIndex((a, i) => i >= plain && !isRedirect(a));
		const way = answers.slice(plain, end < 0 ? undefined : end).flatMap((a) => joined(a, 'location') ?? []);
		const to = way.find((text, i) => address(text, answers[plain + i]!.url)?.startsWith('https:'));
		const shown = to ?? way[0];
		checks.push(finish({ id: 'redirect', name: 'http:// → https://', values: shown ? [shown] : [], why: PLAIN }, to ? 'good' : 'missing', to ? 0 : 3));
	}
	const old = answers.find((a) => /^(?:SSL|TLSv1(?:\.[01])?$)/.test(a.tls ?? ''));
	if (old) checks.push(finish({ id: 'tls', name: old.tls!, values: [], why: PLAIN, notes: [uiLabel('This encryption is outdated. Allow only TLS 1.2 and 1.3.')] }, 'weak', 3));
	return checks;
}

function transport(answer: Answer): Check | null {
	const [value] = values(answer, 'strict-transport-security');
	const base = {
		id: 'hsts', name: 'Strict-Transport-Security', values: value === undefined ? [] : [value],
		why: uiLabel('Browsers use only HTTPS for your site from then on, even if somebody types http://.')
	};
	// Browsers only listen to it over HTTPS. A redirect from an unknown address may well be the one from http:// to there.
	if (answer.url?.startsWith('http:') || (value === undefined && !answer.url && isRedirect(answer))) return null;
	const advice = { better: 'Strict-Transport-Security: max-age=31536000', care: uiLabel('While this is on, visitors can’t get past a certificate error. Start with max-age=300 and raise it once all is well.') };
	if (value === undefined) return finish({ ...base, ...advice }, 'missing', 3);
	const parts = value.split(';').map((p) => p.trim().toLowerCase()).filter(Boolean);
	const ages = parts.filter((p) => p.startsWith('max-age')).map((p) => number(p.split('=')[1] ?? ''));
	const [age = NaN] = ages;
	const all = parts.includes('includesubdomains');
	if (Number.isNaN(age) || ages.length > 1) return finish({ ...base, ...advice, notes: [IGNORED] }, 'weak', 3);
	if (age === 0) return finish({ ...base, ...advice, notes: [uiLabel('max-age=0 switches it off.')] }, 'weak', 3);
	const notes: UiMessage[] = [];
	if (age < 180 * DAY) notes.push(uiLabel('This is a short time. Raise it to a year once all is well.'));
	if (!all) notes.push(uiLabel('Subdomains aren’t included. Add includeSubDomains once each of them has HTTPS.'));
	const short = age < 180 * DAY;
	return finish({ ...base, ...(short ? advice : {}), notes }, short ? 'weak' : 'good', short ? 2 : 0);
}

// ── Headers about pages ─────────────────────────────────────────────

function policy(answer: Answer, policies: Policy[], notes: PolicyNote[], answers: Answer[]): Check {
	const enforced = policies.filter((p) => p.enforced);
	const base = {
		id: 'csp', name: 'Content-Security-Policy', values: policies.map((p) => p.text),
		why: uiLabel('It says which scripts may run on your page. If somebody gets a script of their own into it, the browser blocks it.')
	};
	const care = uiLabel('Start with Content-Security-Policy-Report-Only. It blocks nothing, and the browser’s console shows what would be blocked.');
	if (!policies.length) return finish({ ...base, better: "Content-Security-Policy-Report-Only: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'", care }, 'missing', 2);
	const said: UiMessage[] = [];
	if (!enforced.length) said.push(uiLabel('This one only reports. It blocks nothing until the header is called Content-Security-Policy.'));
	const nonce = repeatedNonce(answers);
	if (nonce) said.push(phrase('{nonce} came twice. A nonce has to be new and random for every answer, or an attacker can use it too.', { nonce }));
	const most = Math.max(nonce ? 3 : 0, ...notes.map((n) => n.weight));
	if (most > 1) said.push(...notes.filter((n) => n.weight > 1).slice(0, 2).map((n) => n.text));
	if (enforced.length && !most) return finish({ ...base, notes: said }, 'good', 0);
	return finish({ ...base, notes: said }, 'weak', enforced.length && most === 3 ? 2 : 1);
}

function framing(answer: Answer, policies: Policy[]): Check {
	const given = values(answer, 'x-frame-options').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
	const list = ancestorsOf(policies);
	const base = {
		id: 'framing', name: 'X-Frame-Options', values: list ? [`frame-ancestors ${list.join(' ')}`, ...given] : given,
		why: FRAMES
	};
	const advice = { better: 'X-Frame-Options: SAMEORIGIN', care: uiLabel('If a certain other site should show your page, name it in frame-ancestors of the Content-Security-Policy instead.') };
	if (list) {
		const name = 'frame-ancestors';
		// It counts more than X-Frame-Options, so it has to change itself.
		if (list.some(isAny)) return finish({ ...base, name, ...advice, better: `Content-Security-Policy: ${withFrames(policies.find((p) => p.enforced && p.where === 'header' && p.directives.some((d) => d.name === name))!)}`, notes: [OPEN] }, 'weak', 2);
		return finish({ ...base, name }, 'good', 0);
	}
	if (!given.length) return finish({ ...base, ...advice }, 'missing', 2);
	// With two different values, browsers block every frame. ALLOW-FROM no longer does anything.
	if (given.some((v) => /^(?:deny|sameorigin)$/i.test(v))) return finish(base, 'good', 0);
	return finish({ ...base, ...advice, notes: [IGNORED, OPEN] }, 'weak', 2);
}

function sniffing(answer: Answer): Check {
	const value = joined(answer, 'x-content-type-options');
	const base = { id: 'nosniff', name: 'X-Content-Type-Options', values: value === null ? [] : [value], why: uiLabel('Browsers don’t guess what a file is. Otherwise they could run an uploaded text or picture as a script.'), better: 'X-Content-Type-Options: nosniff' };
	if (value === null) return finish(base, 'missing', 2);
	// Browsers look at the first value.
	return /^\s*nosniff\s*(?:,|$)/i.test(value) ? finish({ ...base, better: undefined }, 'good', 0) : finish({ ...base, notes: [IGNORED] }, 'weak', 2);
}

const REFERRER = /^(?:no-referrer|no-referrer-when-downgrade|origin|origin-when-cross-origin|same-origin|strict-origin|strict-origin-when-cross-origin|unsafe-url)$/;
function referrer(answer: Answer): Check {
	const value = joined(answer, 'referrer-policy');
	const base = { id: 'referrer', name: 'Referrer-Policy', values: value === null ? [] : [value], why: uiLabel('It decides how much of a page’s address other sites see when somebody follows a link there. An address can have names or codes in it.') };
	const better = 'Referrer-Policy: strict-origin-when-cross-origin';
	if (value === null) return finish({ ...base, better, notes: [uiLabel('Current browsers send others only your site’s name. This header makes sure of it.')] }, 'missing', 1);
	// The last one that a browser knows counts.
	const used = value.toLowerCase().split(',').map((v) => v.trim()).filter((v) => REFERRER.test(v)).at(-1);
	if (!used) return finish({ ...base, better, notes: [IGNORED] }, 'weak', 1);
	return /^(?:unsafe-url|no-referrer-when-downgrade)$/.test(used) ? finish({ ...base, better, notes: [uiLabel('Other sites see the full address, with everything after the question mark.')] }, 'weak', 2) : finish(base, 'good', 0);
}

function permissions(answer: Answer): Check {
	const value = joined(answer, 'permissions-policy');
	const base = { id: 'permissions', name: 'Permissions-Policy', values: value === null ? [] : [value], why: uiLabel('It switches off the camera, the microphone, the location and other things that your site doesn’t use. Then an injected script can’t ask for them either.'), better: 'Permissions-Policy: camera=(), microphone=(), geolocation=()' };
	if (value === null) return finish(base, 'missing', 1);
	// Its older form, Feature-Policy, was written without equals signs.
	if (!value.includes('=')) return finish({ ...base, notes: [IGNORED] }, 'weak', 1);
	const open = [...value.matchAll(/([a-z][a-z-]*)\s*=\s*(?:\*|\([^)]*\*[^)]*\))/gi)].map(([, name]) => name!);
	if (open.length) return finish({ ...base, notes: [phrase('Every site shown inside yours may use {list}.', { list: open.join(', ') })] }, 'weak', 1);
	return finish({ ...base, better: undefined }, 'good', 0);
}

function opener(answer: Answer): Check {
	const value = joined(answer, 'cross-origin-opener-policy');
	const base = { id: 'coop', name: 'Cross-Origin-Opener-Policy', values: value === null ? [] : [value], why: uiLabel('Other sites that open yours in a window, or that yours opens, can’t reach into it.') };
	const advice = { better: 'Cross-Origin-Opener-Policy: same-origin-allow-popups', care: uiLabel('same-origin is stricter, but windows for signing in or paying with another company then stop working.') };
	if (value === null) return finish({ ...base, ...advice }, 'missing', 1);
	if (one(value, 'same-origin', 'same-origin-allow-popups', 'noopener-allow-popups')) return finish(base, 'good', 0);
	return finish({ ...base, ...advice, notes: one(value, 'unsafe-none') ? [] : [IGNORED] }, 'weak', 1);
}
/** These headers only count with exactly one value, in small letters. Sent twice, browsers ignore both. */
const one = (value: string, ...allowed: string[]) => allowed.includes(value.replace(/;.*/, '').trim());

/** These two can break a page, and few sites need them. */
function isolation(answer: Answer): Check[] {
	const embedder = joined(answer, 'cross-origin-embedder-policy');
	const resource = joined(answer, 'cross-origin-resource-policy');
	const judged = (base: Pick<Check, 'id' | 'name' | 'why'>, value: string | null, good: string[], open: string) =>
		value === null || one(value, open) ? finish({ ...base, values: value === null ? [] : [value] }, 'info', 0)
			: one(value, ...good) ? finish({ ...base, values: [value] }, 'good', 0)
			: finish({ ...base, values: [value], notes: [IGNORED] }, 'weak', 1);
	return [
		judged({ id: 'coep', name: 'Cross-Origin-Embedder-Policy', why: uiLabel('Only for pages that use SharedArrayBuffer or need exact clocks. Files from other sites that don’t agree to it stop loading.') }, embedder, ['require-corp', 'credentialless'], 'unsafe-none'),
		judged({ id: 'corp', name: 'Cross-Origin-Resource-Policy', why: uiLabel('Other sites can’t load this file into their pages. Good for files with personal data. Leave it out for pictures and scripts that others should use.') }, resource, ['same-origin', 'same-site'], 'cross-origin')
	];
}

// ── What other sites and caches get ──────────────────────────────────

/** A list of sites, or * for signed-in visitors. */
const REFUSED = uiLabel('Browsers refuse this. Name exactly one site, the one that asked, if it’s on your list.');
function sharing(answer: Answer): Check | null {
	const allowed = values(answer, 'access-control-allow-origin');
	if (!allowed.length) return null;
	const value = allowed.join(', ');
	const signedIn = /^\s*true\s*$/i.test(joined(answer, 'access-control-allow-credentials') ?? '');
	const base = {
		id: 'cors', name: 'Access-Control-Allow-Origin', values: [value, ...(signedIn ? ['Access-Control-Allow-Credentials: true'] : [])],
		why: uiLabel('Scripts of the sites named here may read this answer. All others are kept out without it.')
	};
	if (allowed.length > 1 || value.includes(',')) return finish({ ...base, notes: [REFUSED] }, 'weak', 1);
	if (value === '*') return signedIn
		? finish({ ...base, notes: [REFUSED] }, 'weak', 1)
		: finish({ ...base, notes: [uiLabel('Any site may read this. That’s right for public data, and wrong for everything else.')] }, 'info', 0);
	if (value === 'null') return finish({ ...base, notes: [uiLabel('Every site can make a page that counts as null, so this lets in everybody.')] }, 'weak', signedIn ? 3 : 2);
	const notes: UiMessage[] = [];
	let weight = 0;
	if (answer.origin && answer.origin === value && answer.url && new URL(answer.url).origin !== value) {
		notes.push(uiLabel('The answer names the site that asked. Try it with another name in the Origin header: if that comes back too, every site can read what your visitors see after signing in. Compare it with a fixed list instead.'));
		weight = signedIn ? 2 : 1;
	}
	if (/^http:/i.test(value) && !/^http:\/\/(?:localhost|127\.)/i.test(value)) {
		notes.push(PLAIN);
		weight = Math.max(weight, 2);
	}
	if (!/\borigin\b|\*/i.test(joined(answer, 'vary') ?? '')) {
		notes.push(uiLabel('Send Vary: Origin as well. Otherwise a cache can give one site the answer meant for another.'));
		weight = Math.max(weight, 1);
	}
	return finish({ ...base, notes }, weight ? 'weak' : 'good', weight);
}

const KEPT = uiLabel('This answer sets a cookie, and shared caches may keep it. The next visitor could get the same cookie.');
function caching(answer: Answer, session: boolean): Check {
	const value = joined(answer, 'cache-control');
	const has = (pattern: RegExp) => pattern.test(value ?? '');
	const base = { id: 'cache', name: 'Cache-Control', values: value === null ? [] : [value], why: uiLabel('It says who may keep a copy. Pages for one person must not end up with another.') };
	if (has(/\b(?:no-store|private)\b/i)) return finish(base, 'good', 0);
	const cookies = values(answer, 'set-cookie').length > 0;
	const stored = has(/\bpublic\b/i) || has(/\bs-maxage\s*=\s*"?[1-9]/i) || has(/\bmax-age\s*=\s*"?[1-9]/i);
	if (cookies && stored && !(has(/\bno-cache\b/i) && !has(/\bs-maxage/i)))
		return finish({ ...base, better: 'Cache-Control: no-store', notes: [KEPT] }, 'weak', session ? 3 : 2);
	if (cookies && value === null) return finish({ ...base, better: 'Cache-Control: no-store', notes: [KEPT] }, 'missing', session ? 2 : 1);
	return finish({ ...base, notes: [uiLabel('Fine for pages that are the same for everybody. Pages behind a sign-in need no-store.')] }, 'info', 0);
}

// ── Versions and leftovers ──────────────────────────────────────────

/** Headers that name the software, by what OWASP's Secure Headers Project lists. */
const SOFTWARE = /^(?:server|(?:x-)?powered-by|x-powered-(?:by-\w+|cms)|x-(?:server|cf)-powered-by|x-aspnet(?:mvc)?-version|x-generator|x-generated-by|x-cms|x-framework|x-turbo-charged-by|x-(?:php|umbraco|joomla|cocoon|owa|woodpecker)-version|liferay-portal|oraclecommercecloud-version|product|x-jitsi-release)$/i;
const SWITCHES: [name: RegExp, value: RegExp, where: string, code: string][] = [
	[/^server$/i, /^nginx|openresty/i, 'nginx.conf', 'server_tokens off;'],
	[/^server$/i, /^apache/i, 'httpd.conf', 'ServerTokens Prod'],
	[/^server$/i, /^microsoft-iis/i, 'web.config', '<requestFiltering removeServerHeader="true" />'],
	[/^server$/i, /^microsoft-httpapi|kestrel/i, 'Program.cs', 'builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);'],
	[/^x-powered-by$/i, /^php/i, 'php.ini', 'expose_php = Off'],
	[/^x-powered-by$/i, /^express/i, 'app.js', "app.disable('x-powered-by');"],
	[/^x-powered-by$/i, /^next\.js/i, 'next.config.js', 'poweredByHeader: false'],
	[/^x-powered-by$/i, /^asp\.net/i, 'web.config', '<remove name="X-Powered-By" />'],
	[/^x-aspnet-version$/i, /./, 'web.config', '<httpRuntime enableVersionHeader="false" />'],
	[/^x-aspnetmvc-version$/i, /./, 'Global.asax.cs', 'MvcHandler.DisableMvcResponseHeader = true;']
];
function software(answer: Answer): Check[] {
	const seen = new Set<string>();
	return answer.headers.filter(([name, value]) => SOFTWARE.test(name) && value && (!/^server$/i.test(name) || /\/\s*\d|\d+\.\d/.test(value)) && !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase())).map(([name, value]) => {
		const set = SWITCHES.find(([n, v]) => n.test(name) && v.test(value));
		return finish({
			id: `software-${name.toLowerCase()}`, name: usualName(name), values: values(answer, name.toLowerCase()),
			why: uiLabel('Automatic attacks look for versions with known holes. Hiding yours doesn’t close any, so keep the software up to date first.'),
			fix: set && { where: set[2], code: set[3] }
		}, 'shown', 1);
	});
}

/** X-XSS-Protection was a filter that attackers could misuse. The next ones were for Flash, Internet Explorer or certificates. */
const LEFTOVERS = ['x-xss-protection', 'public-key-pins', 'public-key-pins-report-only', 'expect-ct', 'x-permitted-cross-domain-policies', 'x-download-options', 'p3p', 'x-ua-compatible', 'x-content-security-policy', 'x-webkit-csp', 'feature-policy'];
const leftovers = (answer: Answer): Check[] =>
	LEFTOVERS.flatMap((name) => {
		const found = answer.headers.filter(([n]) => n.toLowerCase() === name);
		const off = name === 'x-xss-protection' && found.every(([, v]) => /^\s*0\b/.test(v));
		return found.length && !off ? [finish({ id: `old-${name}`, name: usualName(name), values: found.map(([, v]) => v), why: UNUSED }, 'old', 1)] : [];
	});

// ── Cookies ─────────────────────────────────────────────────────────

export interface Cookie {
	name: string;
	secure: boolean;
	httpOnly: boolean;
	sameSite: string | null;
	domain: string | null;
	path: string | null;
	/** Seconds from now, or null for one that ends with the browser. */
	lifetime: number | null;
	/** By its name, what keeps somebody signed in. */
	session: boolean;
}

export function readCookie(text: string, now = Date.now()): Cookie | null {
	const [pair = '', ...rest] = text.split(';');
	const name = pair.slice(0, pair.indexOf('=') < 0 ? pair.length : pair.indexOf('=')).trim();
	if (!name) return null;
	const given = new Map<string, string>();
	for (const part of rest) {
		const [key = '', ...value] = part.split('=');
		given.set(key.trim().toLowerCase(), value.join('=').trim());
	}
	const age = given.has('max-age') ? Number(given.get('max-age')) : NaN;
	const until = given.has('expires') ? Date.parse(given.get('expires')!.replace(/(\d\d)-([A-Za-z]{3})-(\d{2,4})/, '$1 $2 $3')) : NaN;
	return {
		name, secure: given.has('secure'), httpOnly: given.has('httponly'), sameSite: given.get('samesite')?.toLowerCase() || null,
		domain: given.get('domain')?.replace(/^\./, '') || null, path: given.get('path') || null,
		lifetime: Number.isFinite(age) ? age : Number.isFinite(until) ? Math.round((until - now) / 1000) : null,
		session: /sess|(?:^|[._-])sid(?:$|[._-])|auth|token|jwt|login|remember|identity|signin/i.test(name) && !isProof(name)
	};
}
/** Tokens against forged requests. Scripts often have to read them. */
const isProof = (name: string) => /csrf|xsrf|antiforgery/i.test(name);

const SETTINGS: [name: RegExp, where: string, code: string][] = [
	[/^PHPSESSID$/, 'php.ini', 'session.cookie_secure = 1\nsession.cookie_httponly = 1\nsession.cookie_samesite = "Lax"'],
	[/^connect\.sid$/, 'express-session', "cookie: { secure: true, httpOnly: true, sameSite: 'lax' }"],
	[/^sessionid$/, 'settings.py (Django)', 'SESSION_COOKIE_SECURE = True\nSESSION_COOKIE_HTTPONLY = True\nSESSION_COOKIE_SAMESITE = "Lax"'],
	[/^session$/, 'Flask', "app.config.update(SESSION_COOKIE_SECURE=True, SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE='Lax')"],
	[/^laravel_session$|_session$/, 'config/session.php (Laravel)', "'secure' => true,\n'http_only' => true,\n'same_site' => 'lax',"],
	[/^JSESSIONID$/, 'web.xml', '<session-config>\n  <cookie-config>\n    <http-only>true</http-only>\n    <secure>true</secure>\n  </cookie-config>\n</session-config>'],
	[/^ASP\.NET_SessionId$/i, 'web.config', '<httpCookies httpOnlyCookies="true" requireSSL="true" sameSite="Lax" />']
];

function cookie(text: string): Check | null {
	const c = readCookie(text);
	if (!c) return null;
	const base = {
		id: `cookie-${c.name}`, name: c.name, cookie: true as const, values: [hidden(text)],
		why: c.session ? uiLabel('By its name, this cookie keeps somebody signed in. Whoever gets it can use their account.') : uiLabel('By its name, this cookie isn’t about signing in.')
	};
	// This one is being deleted.
	if (c.lifetime !== null && c.lifetime <= 0) return null;
	const notes: UiMessage[] = [];
	let weight = 0;
	const note = (found: boolean, much: number, message: UiMessage) => {
		if (!found) return;
		notes.push(message);
		weight = Math.max(weight, much);
	};
	const lower = c.name.toLowerCase();
	const [host, safe, http] = [/^__host-/.test(lower), /^__secure-/.test(lower), /^__(?:host-)?http-/.test(lower)];
	note((host && (!c.secure || c.domain !== null || c.path !== '/')) || (safe && !c.secure) || (http && !(c.secure && c.httpOnly)), 3, uiLabel('Browsers refuse this cookie. A name with __Host- needs Secure, Path=/ and no Domain. One with __Secure- needs Secure.'));
	note(!c.secure && c.sameSite === 'none', 3, uiLabel('Browsers refuse SameSite=None without Secure.'));
	note(!c.secure && c.sameSite !== 'none', c.session ? 3 : 1, uiLabel('Secure is missing, so it’s also sent over http://, where others can read it.'));
	note(!c.httpOnly && c.session, 3, uiLabel('HttpOnly is missing, so scripts can read it, also injected ones.'));
	note(c.sameSite === null, c.session ? 2 : 1, uiLabel('SameSite is missing. Some browsers then send it even when another site starts the request.'));
	note(c.sameSite === 'none' && c.secure && c.session, 1, uiLabel('SameSite=None sends it with requests that other sites start. Only keep this if your site works inside others.'));
	note(c.sameSite !== null && !/^(?:lax|strict|none)$/.test(c.sameSite), 2, phrase('Browsers don’t know {value} and ignore it. Check the spelling.', { value: `SameSite=${c.sameSite}` }));
	note(c.domain !== null && c.session, 1, phrase('All subdomains of {domain} get it. Leave Domain out if only this site needs it.', { domain: c.domain ?? '' }));
	const days = Math.round((c.lifetime ?? 0) / DAY);
	note(c.session && days > 30, 1, phrase('It lasts {count} days. Shorter is safer for a sign-in.', { count: days }));
	if (c.session && !weight && !host) notes.push(phrase('Call it __Host-{name} and browsers make sure that it stays this way.', { name: c.name }));
	const better = `Set-Cookie: ${c.name}=…; Path=${c.path ?? '/'}; Secure${c.httpOnly || c.session ? '; HttpOnly' : ''}; SameSite=${c.sameSite === 'strict' ? 'Strict' : c.sameSite === 'none' && c.secure ? 'None' : 'Lax'}${c.lifetime !== null ? `; Max-Age=${c.session ? Math.min(c.lifetime, 30 * DAY) : c.lifetime}` : ''}`;
	const set = weight && c.session ? SETTINGS.find(([name]) => name.test(c.name)) : undefined;
	return finish({ ...base, notes, ...(weight ? { better } : {}), fix: set && { where: set[1], code: set[2] } }, weight ? 'weak' : 'good', weight);
}
/** A Set-Cookie line without the value, which can be somebody's sign-in. */
export const hidden = (text: string) => text.replace(/^([^=;]*=)[^;]*/, '$1…');

// ── All of it ───────────────────────────────────────────────────────

/** `answer` is the one to judge. The others show how visitors get there. */
export async function checkAnswer(answer: Answer, answers: Answer[], onlyPolicy = false): Promise<Report> {
	const policies = policiesOf(answer);
	const policyNotes = policies.length ? await checkPolicies(policies) : [];
	if (onlyPolicy) {
		if (policies.some((p) => p.where === 'header') && !policies.some((p) => p.directives.some((d) => d.name === 'frame-ancestors'))) policyNotes.push({ weight: 1, directive: 'frame-ancestors', value: '', text: FRAMES });
		return { policies, policyNotes, checks: [policy(answer, policies, policyNotes, answers)] };
	}
	// Who may show the page in a frame has a check of its own here.
	const others = policyNotes.filter((n) => n.directive !== 'frame-ancestors');
	const cookies = new Map<string, Check>();
	// Of those with the same name, the worst one counts.
	for (const c of answers.flatMap((a) => values(a, 'set-cookie')).map(cookie)) if (c && c.weight >= (cookies.get(c.name)?.weight ?? 0)) cookies.set(c.name, c);
	const session = values(answer, 'set-cookie').some((v) => readCookie(v)?.session);
	const page = isPage(answer);
	const checks = [
		...encryption(answers), transport(answer),
		...(page || policies.length ? [policy(answer, policies, others, answers), framing(answer, policies)] : []),
		...(isRedirect(answer) ? [] : [sniffing(answer)]),
		...(page ? [referrer(answer), permissions(answer), opener(answer)] : []),
		sharing(answer), caching(answer, session),
		...(page ? isolation(answer) : []),
		...cookies.values(), ...software(answer), ...leftovers(answer)
	].filter((c) => c !== null);
	return { checks, policies, policyNotes };
}

/** What to do, most important first. What takes one line comes before a policy, which takes longer. */
export const nextSteps = (checks: Check[]) => checks.filter((c) => c.weight > 0).sort((a, b) => b.weight - a.weight || Number(a.id === 'csp') - Number(b.id === 'csp'));

/** What a step is called. */
export function stepTitle({ id, name, cookie, state }: Check): UiMessage {
	if (id === 'redirect') return uiLabel('Send visitors from http:// to https://');
	if (cookie) return phrase('Protect the cookie {name}', { name });
	if (state === 'missing') return phrase('Add {label}', { label: name });
	if (state === 'shown' && name === 'Server') return phrase('Hide the version in {name}', { name });
	if (state === 'old' || state === 'shown') return phrase('Remove {value}', { value: name });
	return phrase('Improve {name}', { name });
}
