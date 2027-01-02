/**
 * What a Content-Security-Policy allows, in plain words. Google's csp_evaluator finds the known ways around a policy.
 * It doesn't know that a page can have several policies, which all count, nor who else can publish on a shared host.
 */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { joined, values, type Answer } from './read';

export interface PolicyNote {
	/** 3: the policy doesn't stop injected scripts. 2: a gap. 1: could be tighter. 0: good to know. */
	weight: number;
	directive: string;
	value: string;
	text: UiMessage;
	/** What it leaves open. A second policy on the same page can close it. */
	gap?: 'scripts' | 'eval' | 'object-src' | 'base-uri' | 'form-action' | 'http';
}
export interface Policy {
	text: string;
	/** False for Content-Security-Policy-Report-Only, which blocks nothing. */
	enforced: boolean;
	where: 'header' | 'meta';
	directives: { name: string; label: string; values: string[] }[];
}

export const UNUSED = uiLabel('Current browsers ignore it. You can remove it.');
/** What the directives that most policies have decide about. */
const LABELS: Record<string, string> = {
	'default-src': uiLabel('Everything that has no line of its own'), 'script-src': uiLabel('Scripts'), 'script-src-elem': uiLabel('Scripts'), 'script-src-attr': uiLabel('Scripts'),
	'style-src': uiLabel('Styles'), 'style-src-elem': uiLabel('Styles'), 'style-src-attr': uiLabel('Styles'), 'img-src': uiLabel('Pictures'), 'media-src': uiLabel('Video and audio'),
	'connect-src': uiLabel('What scripts may connect to'), 'frame-src': uiLabel('Pages shown inside this page'), 'child-src': uiLabel('Pages shown inside this page'), 'fenced-frame-src': uiLabel('Pages shown inside this page'),
	'form-action': uiLabel('Where forms may be sent'), 'frame-ancestors': uiLabel('Who may show this page in a frame')
};
const OTHERS = new Set(['font-src', 'worker-src', 'object-src', 'manifest-src', 'base-uri', 'sandbox', 'require-trusted-types-for', 'trusted-types', 'upgrade-insecure-requests', 'report-to', 'report-uri']);
const OUTDATED = new Set(['prefetch-src', 'plugin-types', 'block-all-mixed-content', 'navigate-to', 'reflected-xss', 'referrer', 'disown-opener', 'require-sri-for']);
const isKnown = (name: string) => Object.hasOwn(LABELS, name) || OTHERS.has(name) || OUTDATED.has(name);
/** Hosts where anybody can publish a file. Allowing one allows everybody's scripts. */
const SHARED = /(?:^|\.)(?:jsdelivr\.net|unpkg\.com|esm\.sh|skypack\.dev|jspm\.(?:io|dev)|esm\.run|rawgit\.com|rawgithack\.com|githubusercontent\.com|github\.io|gitlab\.io|pages\.dev|workers\.dev|r2\.dev|netlify\.app|vercel\.app|herokuapp\.com|azurewebsites\.net|azureedge\.net|blob\.core\.windows\.net|web\.app|firebaseapp\.com|appspot\.com|storage\.googleapis\.com|amazonaws\.com|cloudfront\.net|akamaihd\.net|glitch\.me|replit\.app|surge\.sh|onrender\.com|fly\.dev|codepen\.io|jsbin\.com)$/i;
/** Words for newer features that csp_evaluator calls mistakes. */
const NEWER = /^'(?:trusted-types-eval|unsafe-webtransport-hashes|unsafe-allow-redirects|report-sha(?:256|384|512)|url-sha(?:256|384|512)-[\w+/=-]+|eval-sha(?:256|384|512)-[\w+/=-]+|allow-duplicates)'$/;

/** The directives of one policy. The first of each name counts, as in browsers. */
export function readPolicy(text: string): { name: string; values: string[] }[] {
	const found = new Map<string, string[]>();
	for (const part of text.split(';')) {
		const [name = '', ...rest] = part.trim().split(/\s+/);
		if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), rest);
	}
	return [...found].map(([name, list]) => ({ name, values: list }));
}

/** Every policy that comes with an answer. A header can hold several, with commas between them. */
export function policiesOf(answer: Answer): Policy[] {
	const all = [
		...values(answer, 'content-security-policy').map((text) => ({ text, enforced: true, where: 'header' as const })),
		...values(answer, 'content-security-policy-report-only').map((text) => ({ text, enforced: false, where: 'header' as const })),
		...answer.meta.map((text) => ({ text, enforced: true, where: 'meta' as const }))
	];
	return all.flatMap(({ text, ...rest }) => text.split(',').filter((t) => t.trim()).map((one) => ({
		...rest, text: one.trim(), directives: readPolicy(one).map((d) => ({ ...d, label: Object.hasOwn(LABELS, d.name) ? LABELS[d.name]! : '' }))
	})));
}

const framesOf = (policy: Policy) => policy.directives.find((d) => d.name === 'frame-ancestors')?.values;
/** Who may show the page in a frame: null when no policy says so. All policies count, so that's the strictest. A <meta> tag can't. */
export function ancestorsOf(policies: Policy[]): string[] | null {
	const lists = policies.filter((p) => p.enforced && p.where === 'header').map(framesOf).filter((list) => list !== undefined);
	return lists.find((list) => !list.some(isAny)) ?? lists[0] ?? null;
}
/** A policy that lets every site show the page, without that. */
export const withFrames = (policy: Policy) => (framesOf(policy)?.some(isAny) ? policy.text.replace(/(^|;)(\s*)frame-ancestors(?=[\s;]|$)[^;]*/i, "$1$2frame-ancestors 'self'") : policy.text);

export const FRAMES = uiLabel('Other sites can’t show your page inside theirs and trick people into clicking on it (clickjacking).');
export const OPEN = uiLabel('As it is, any site may show your page.');
/** A source that stands for every site. */
export const isAny = (source: string) => /^(?:\*|https?:|https?:\/\/\*)$/i.test(source);
const EVAL = uiLabel('Scripts may turn text into code. Remove this if none of your libraries needs it.');
const host = (source: string) => /^(?:[a-z][a-z\d+.-]*:)?(?:\/\/)?([^/:]+)/i.exec(source)?.[1] ?? '';
const unknown = (value: string) => phrase('Browsers don’t know {value} and ignore it. Check the spelling.', { value });
const others = (value: string) => phrase('{host} has files by other people, and some of them run any script they’re given. Name the exact file, or use its hash.', { host: host(value) });
/** A source that csp_evaluator can work with. It stops at addresses that it can't take apart. */
function readable(source: string): boolean {
	if (source.startsWith("'") || /^[a-z][a-z\d+.-]*:$/i.test(source)) return true;
	try {
		new URL(`https://${source.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^\/\//, '').replace(':*', '').replace('*', 'any')}`);
		return true;
	} catch {
		return false;
	}
}

/** What's wrong with one policy. */
async function notesOf(policy: Policy): Promise<PolicyNote[]> {
	const [{ CspEvaluator, DEFAULT_CHECKS, STRICTCSP_CHECKS }, { CspParser }, { Type }] = await Promise.all([
		import('csp_evaluator/dist/evaluator.js'), import('csp_evaluator/dist/parser.js'), import('csp_evaluator/dist/finding.js')
	]);
	const { directives } = policy;
	const of = (name: string) => directives.find((d) => d.name === name)?.values;
	const scripts = of('script-src') ?? of('default-src');
	const notes: PolicyNote[] = [];
	const note = (weight: number, directive: string, value: string, text: UiMessage, gap?: PolicyNote['gap']) => void notes.push({ weight, directive, value, text, gap });

	for (const { name, values: list } of directives) {
		for (const value of list)
			if (!readable(value)) note(1, name, value, phrase('{value} isn’t an address, so browsers ignore it.', { value }));
			else if (name === 'frame-ancestors' && isAny(value)) note(2, name, value, OPEN);
		if (OUTDATED.has(name)) note(1, name, '', UNUSED);
		else if (!isKnown(name)) note(2, name, '', unknown(name));
	}
	const clean = directives.filter((d) => isKnown(d.name)).map((d) => [d.name, ...d.values.filter(readable)].join(' ')).join('; ');
	const { csp } = new CspParser(clean);
	for (const { type, directive, value = '' } of new CspEvaluator(csp).evaluate(STRICTCSP_CHECKS, DEFAULT_CHECKS)) {
		// What's in a line that browsers ignore doesn't matter.
		if (!isKnown(directive)) continue;
		switch (type) {
			case Type.SCRIPT_UNSAFE_INLINE:
				note(3, directive, value, uiLabel('Scripts written into the page may run, and so may ones that somebody else gets into it. That’s the attack a policy should stop. Mark your own scripts with a nonce or a hash instead.'), 'scripts');
				break;
			case Type.SCRIPT_UNSAFE_EVAL:
				note(2, directive, value, EVAL, 'eval');
				break;
			case Type.PLAIN_URL_SCHEMES:
			case Type.PLAIN_WILDCARD: {
				const other = directive === 'base-uri' || directive === 'object-src';
				note(other ? 2 : 3, directive, value, phrase('{value} allows any address, also an attacker’s.', { value }), other ? directive : 'scripts');
				break;
			}
			case Type.MISSING_DIRECTIVES:
				if (directive === 'script-src') note(3, directive, '', uiLabel('The policy says nothing about scripts, so it doesn’t stop injected ones. Add a line for script-src or default-src.'), 'scripts');
				else if (directive === 'object-src') note(1, directive, '', uiLabel('Add object-src \'none\'. No site needs plug-ins any more.'), directive);
				break;
			case Type.SCRIPT_ALLOWLIST_BYPASS:
				// Only the entries on Google's lists are findings. The rest are reminders.
				if (!value.startsWith("'") && !SHARED.test(host(value)) && (await onLists(value, scripts ?? []))) note(3, directive, value, others(value), 'scripts');
				break;
			case Type.NONCE_LENGTH:
				note(2, directive, value, uiLabel('This nonce is too short to be hard to guess. Make a new one of at least 16 random bytes for every answer.'));
				break;
			case Type.NONCE_CHARSET:
				note(2, directive, value, unknown(value));
				break;
			case Type.IP_SOURCE:
				note(1, directive, value, uiLabel('Browsers ignore IP addresses here, except that of your own computer. Use the site’s name.'));
				break;
			case Type.SRC_HTTP:
				note(2, directive, value, uiLabel('This loads without encryption, so others on the network can change it. Use https://.'), 'http');
				break;
			case Type.STRICT_DYNAMIC_NOT_STANDALONE:
				note(3, directive, "'strict-dynamic'", uiLabel('Without a nonce or a hash, this blocks every script of the page.'));
				break;
			case Type.IGNORED:
				note(0, directive, value, uiLabel('Because of the nonce or hash beside it, only very old browsers use this.'));
				break;
			case Type.MISSING_SEMICOLON:
				note(2, directive, value, phrase('Is a semicolon missing before {value}? As it is, browsers take it for an address.', { value }));
				break;
			case Type.INVALID_KEYWORD:
				if (NEWER.test(value)) break;
				note(2, directive, value, value.startsWith("'") ? unknown(value) : phrase('Put {value} in single quotes. Without them, browsers take it for a site’s name.', { value }));
				break;
		}
	}
	const line = of('script-src') ? 'script-src' : 'default-src';
	// A line for script-src-elem decides alone where files with scripts may come from. With 'strict-dynamic', browsers ignore addresses.
	const files = of('script-src-elem') ?? scripts ?? [];
	for (const value of files.some((v) => /^'strict-dynamic'$/i.test(v)) ? [] : files) {
		const from = of('script-src-elem') ? 'script-src-elem' : line;
		if (SHARED.test(host(value)) && !/[^/]\/[^/]/.test(value.replace(/^[\w+.-]*:?\/\//, ''))) note(3, from, value, others(value), 'scripts');
		if (/^(?:blob|filesystem):$/i.test(value)) note(2, from, value, EVAL, 'eval');
	}
	if (scripts?.some((v) => /^'(?:wasm-unsafe-eval|wasm-eval)'$/i.test(v))) note(0, line, "'wasm-unsafe-eval'", uiLabel('This allows only WebAssembly, not text as code. It’s fine if your site uses WebAssembly.'));
	// default-src doesn't stand in for these two.
	if (scripts && !of('base-uri')) note(csp.policyHasScriptNonces() || csp.policyHasStrictDynamic() ? 2 : 1, 'base-uri', '', uiLabel('Add base-uri \'none\'. Otherwise an injected tag could make your own short script addresses lead to another site.'), 'base-uri');
	for (const value of of('form-action') ?? []) if (isAny(value)) note(1, 'form-action', value, phrase('{value} allows any address, also an attacker’s.', { value }), 'form-action');
	if (scripts && !of('form-action')) note(1, 'form-action', '', uiLabel('Add form-action \'self\'. Otherwise an injected form could send what visitors type to another site.'), 'form-action');
	return notes;
}

async function onLists(source: string, scripts: string[]): Promise<boolean> {
	const [angular, jsonp, { matchWildcardUrls }] = await Promise.all([import('csp_evaluator/dist/allowlist_bypasses/angular.js'), import('csp_evaluator/dist/allowlist_bypasses/jsonp.js'), import('csp_evaluator/dist/utils.js')]);
	const url = `//${source.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^\/\//, '')}`;
	const callback = matchWildcardUrls(url, jsonp.URLS);
	return !!matchWildcardUrls(url, angular.URLS) || (!!callback && !(jsonp.NEEDS_EVAL.includes(callback.hostname) && !scripts.includes("'unsafe-eval'")));
}

/**
 * Notes about all policies of an answer together. A script has to get past every policy that's enforced, so what one of
 * them leaves open only matters if all the others do too.
 */
export async function checkPolicies(policies: Policy[]): Promise<PolicyNote[]> {
	const enforced = policies.filter((p) => p.enforced);
	const counting = enforced.length ? enforced : policies;
	const each = await Promise.all(counting.map(notesOf));
	const framed = counting.map(framesOf).some((list) => list && !list.some(isAny));
	const open = each.map((list) => {
		const gaps = new Set(list.map((n) => n.gap));
		// Without a line about scripts, nothing about them is closed.
		if (list.some((n) => n.gap === 'scripts' && !n.value)) gaps.add('eval').add('http');
		return gaps;
	});
	const seen = new Set<string>();
	return each.flat().filter((n) => {
		const key = `${n.directive} ${n.value} ${JSON.stringify(n.text)}`;
		if (seen.has(key) || (n.gap && !open.every((gaps) => gaps.has(n.gap))) || (framed && n.text === OPEN)) return false;
		return seen.add(key);
	}).sort((a, b) => b.weight - a.weight);
}

/** A nonce that came twice isn't random. It has to be new each time. */
export function repeatedNonce(answers: Answer[]): string | null {
	const seen = new Set<string>();
	for (const answer of answers) {
		const nonces = new Set(joined(answer, 'content-security-policy')?.match(/'nonce-[^']+'/g));
		for (const nonce of nonces) {
			if (seen.has(nonce)) return nonce;
			seen.add(nonce);
		}
	}
	return null;
}
