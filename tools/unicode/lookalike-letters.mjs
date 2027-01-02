// Makes packages/tools/src/security/lookalike-letters.ts from Unicode's list of characters that look alike.
// Usage: curl -O https://www.unicode.org/Public/security/latest/confusables.txt
//        node tools/unicode/lookalike-letters.mjs confusables.txt > packages/tools/src/security/lookalike-letters.ts
// The list has nearly 7,000 pairs. Only those matter here that a browser accepts in a web address, and that look like an
// ordinary letter, digit or sign.
import { readFileSync } from 'node:fs';
import { domainToASCII, domainToUnicode } from 'node:url';

const source = readFileSync(process.argv[2], 'utf8');
const version = /^# Version: (.+)$/m.exec(source)?.[1].trim() ?? 'unknown version';
const characters = (codes) => String.fromCodePoint(...codes.trim().split(/\s+/).map((code) => parseInt(code, 16)));
const pairs = new Map();
for (const line of source.split('\n')) {
	const [, from, to] = /^\uFEFF?([0-9A-F]+)\s*;\s*([0-9A-F ]+?)\s*;/.exec(line) ?? [];
	if (from) pairs.set(characters(from), characters(to));
}

/** What a text looks like: the list maps every character of a group onto the same one, such as 1, I and | onto l. */
const lookOf = (text) => [...text.normalize('NFD')].map((c) => pairs.get(c) ?? c).join('').normalize('NFD').replace(/\p{M}/gu, '');
const ordinary = new Map();
for (const text of [...'abcdefghijklmnopqrstuvwxyz0123456789-/.?#:@', 'oo', 'll', 'rn', 'ae', 'oe'])
	if (!ordinary.has(lookOf(text))) ordinary.set(lookOf(text), text);

const found = {};
for (const [from] of pairs) {
	const like = ordinary.get(lookOf(from));
	if (like === undefined || /^[\0-\x7f]$/.test(from)) continue;
	const host = domainToASCII(`x${from}x.com`);
	// A browser turns some into an ordinary letter by itself, such as full-width ones, and refuses others.
	if (host.startsWith('xn--') && domainToUnicode(host).includes(from)) (found[like] ??= []).push(from);
}
/** Letters that are written from right to left would mix up the line in an editor. */
const written = (c) => (/[\u0590-\u08ff\ufb1d-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}\p{M}]/u.test(c) ? `\\u{${c.codePointAt(0).toString(16)}}` : c);
const lines = Object.keys(found).sort().map((like) => `\t'${like}': '${found[like].map(written).join('')}'`);
console.log(`/**
 * Characters that a browser accepts in a web address and that look like an ordinary letter, digit or sign, by what they look
 * like. From Unicode's confusables.txt, version ${version}, © Unicode, Inc. (Unicode-3.0).
 * Made by tools/unicode/lookalike-letters.mjs. Don't edit it by hand.
 */
export const LOOKALIKES: Record<string, string> = {
${lines.join(',\n')}
};`);
