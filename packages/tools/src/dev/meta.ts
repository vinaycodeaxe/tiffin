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
