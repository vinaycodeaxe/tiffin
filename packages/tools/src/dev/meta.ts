import { defineTool } from '../lib/util';

export const regex = defineTool({
	id: 'dev.regex',
	version: 1,
	title: 'Regex tester',
	summary: 'Live matches, capture groups and replace — safe from runaway patterns.',
	category: 'dev',
	keywords: ['regular expression', 'regexp', 'pattern', 'match', 'replace', 'capture groups'],
	icon: 'regex',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'regex',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Test JavaScript regular expressions with live highlighting, named groups and replacement preview. Patterns run in a sandboxed worker with a time limit.',
		steps: ['Type a pattern and flags.', 'Paste test text.', 'See matches, groups and the replaced output.']
	}
});

export const diff = defineTool({
	id: 'dev.diff',
	version: 1,
	title: 'Diff checker',
	summary: 'Compare text, code or JSON side by side and export a patch.',
	category: 'dev',
	keywords: ['compare', 'difference', 'text compare', 'json diff', 'patch', 'changes'],
	icon: 'git-compare',
	kind: 'studio',
	accepts: ['text/*', 'application/json'],
	produces: ['text/plain'],
	batch: 'none',
	env: 'main',
	ui: 'diff',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Paste or drop two versions to see every added and removed line — with whitespace-insensitive and JSON-aware modes.',
		steps: ['Paste the original and the changed text (or drop two files).', 'Pick line or word mode.', 'Copy or download a .patch.']
	}
});

/** Shared fields for catalogue entries that open a tab of the codec studio. */
const codecTab = {
	version: 1,
	category: 'dev',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'codec',
	alias: 'dev.codec',
	offlineReady: true,
	params: []
} as const;

export const jwt = defineTool({
	...codecTab,
	id: 'dev.jwt',
	title: 'JWT decoder',
	summary: 'Decode JSON Web Tokens, see when they expire and verify HS256 signatures.',
	keywords: ['jwt', 'json web token', 'decode jwt', 'bearer token', 'jwt debugger', 'verify jwt', 'claims'],
	icon: 'badge-check',
	mode: 'jwt',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Paste a JWT to read its header and payload, see issued and expiry times in your timezone, and verify HMAC signatures with your secret — the token never leaves this device.',
		steps: ['Paste the token (a “Bearer …” header works too).', 'Read the decoded header, payload and expiry.', 'Optionally paste the shared secret to verify the signature.'],
		faq: [{ q: 'Is it safe to paste production tokens here?', a: 'Decoding happens entirely in your browser and nothing is sent anywhere. Still, treat live tokens like passwords.' }]
	}
});

export const uuid = defineTool({
	...codecTab,
	id: 'dev.uuid',
	title: 'UUID generator',
	summary: 'Generate random v4 or time-sortable v7 UUIDs, up to 1,000 at a time.',
	keywords: ['uuid', 'guid', 'uuid v4', 'uuid v7', 'random id', 'unique id', 'bulk uuid'],
	icon: 'fingerprint-pattern',
	mode: 'uuid',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Generate UUIDs (v4 random or v7 time-ordered) with your device’s secure random generator — in bulk, upper or lower case, with or without hyphens.',
		steps: ['Pick v7 (sortable) or v4 (random).', 'Choose how many and the format.', 'Copy them all at once.']
	}
});

export const base64 = defineTool({
	...codecTab,
	id: 'dev.base64',
	title: 'Base64 encode & decode',
	summary: 'Encode text or files to Base64 and decode Base64 back — UTF-8 safe.',
	keywords: ['base64', 'base64 decode', 'base64 encode', 'data url', 'base64url', 'atob', 'btoa'],
	icon: 'binary',
	mode: 'base64',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Convert text to Base64 (standard or URL-safe) and back, turn files into data URLs, and save decoded binary as a file — all offline.',
		steps: ['Choose Encode or Decode.', 'Paste text, or pick a file to make a data URL.', 'Copy the result.']
	}
});

export const urlCodec = defineTool({
	...codecTab,
	id: 'dev.url',
	title: 'URL encode & decode',
	summary: 'Percent-encode text for URLs, decode %20-style strings and split a URL into parts.',
	keywords: ['url encode', 'url decode', 'percent encoding', 'encodeuricomponent', 'query string', 'urlencode'],
	icon: 'link',
	mode: 'url',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Percent-encode or decode URL components or whole URLs, and see the protocol, host, path and every query parameter at a glance.',
		steps: ['Choose Encode or Decode.', 'Paste the text or link.', 'Copy the result or read the URL parts.']
	}
});

export const hash = defineTool({
	...codecTab,
	id: 'dev.hash',
	title: 'Hash generator',
	summary: 'MD5, SHA-1, SHA-256 and SHA-512 hashes of any text, as you type.',
	keywords: ['md5', 'sha256', 'sha1', 'sha512', 'hash text', 'checksum', 'md5 generator', 'sha256 generator'],
	icon: 'hash',
	mode: 'hash',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Type or paste text to get its MD5, SHA-1, SHA-256 and SHA-512 hashes instantly. For files of any size, use File checksum.',
		steps: ['Paste the text.', 'Read all four hashes as you type.', 'Copy the one you need.'],
		limits: ['MD5 and SHA-1 are fine for checksums but not for passwords or security.']
	}
});

export const htmlEntities = defineTool({
	...codecTab,
	id: 'dev.html',
	title: 'HTML entity encoder',
	summary: 'Escape < > & " for HTML and decode &amp;-style entities back to text.',
	keywords: ['html entities', 'html escape', 'html unescape', 'encode html', 'decode html', '&amp;', '&nbsp;'],
	icon: 'shapes',
	mode: 'html',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		answer: 'Escape text so it shows literally inside HTML, or decode named and numeric entities like &amp; and &#x1F371; back to characters.',
		steps: ['Choose Encode or Decode.', 'Paste your text or HTML.', 'Copy the result.']
	}
});

export const codec = defineTool({
	id: 'dev.codec',
	version: 1,
	title: 'Encode, decode & hash',
	summary: 'Base64, URL, HTML entities, JWT, hashes, UUIDs and timestamps.',
	category: 'dev',
	keywords: ['base64', 'url encode', 'jwt decoder', 'sha256', 'md5', 'hash', 'uuid', 'unix timestamp', 'epoch', 'html entities'],
	icon: 'binary',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'codec',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Everyday developer conversions in one place — decode JWTs, Base64, URLs and timestamps, hash text and generate UUIDs, all offline.',
		steps: ['Pick a tab (Base64, URL, JWT, Hash, Time, UUID).', 'Paste your input.', 'Copy the result.']
	}
});

export const color = defineTool({
	id: 'dev.color',
	version: 1,
	title: 'Colour converter & contrast checker',
	summary: 'HEX, RGB, HSL, HWB, OKLCH and CMYK — plus WCAG contrast with fixes that pass.',
	category: 'dev',
	keywords: ['color converter', 'hex to rgb', 'rgb to hex', 'hsl', 'oklch', 'cmyk', 'contrast checker', 'wcag', 'accessibility', 'a11y', 'color picker'],
	icon: 'contrast',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'color',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Paste any CSS colour to get HEX, RGB, HSL, HWB, OKLCH, OKLab and CMYK, then check text against a background for WCAG AA and AAA — with the closest colours that pass.',
		steps: ['Type or pick a colour (any CSS format works).', 'Copy the format you need.', 'Set text and background colours to check contrast and apply a suggested fix.'],
		limits: ['CMYK values are a profile-free estimate; your printer’s colour profile decides the exact ink mix.'],
		faq: [{ q: 'What contrast do I need?', a: 'WCAG AA asks for 4.5:1 for normal text and 3:1 for large text (24 px, or 18.66 px bold) and for icons and UI controls. AAA raises text to 7:1 and 4.5:1.' }]
	}
});
