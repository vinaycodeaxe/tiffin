import type { ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

export const regex = defineTool({
	id: 'dev.regex',
	version: 1,
	title: 'Regex tester',
	summary: 'Highlight, split or replace matches and export capture groups in a time-limited worker.',
	category: 'dev',
	keywords: ['regular expression', 'regexp', 'pattern', 'match', 'replace', 'capture groups', 'escape regex', 'literal', 'split text', 'export matches'],
	icon: 'regex',
	kind: 'studio',
	temporary: true,
	accepts: [],
	produces: ['application/json'],
	batch: 'none',
	env: 'main',
	ui: 'regex',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Regex tester online — highlight, replace and groups',
		answer: 'Test JavaScript regular expressions with live highlighting, named groups and replacement preview. Patterns run in a sandboxed worker with a time limit.',
		steps: ['Type a pattern and flags, or choose literal text.', 'Paste test text.', 'Review highlights, replacement or split output. Open Groups to save the matches as JSON.']
	}
});

export const diff = defineTool({
	id: 'dev.diff',
	version: 1,
	title: 'Diff checker',
	summary: 'Compare text, code or JSON side by side and export a patch.',
	category: 'dev',
	keywords: ['compare', 'difference', 'text compare', 'json diff', 'patch', 'changes', 'version control terms', 'git reference'],
	icon: 'diff',
	kind: 'studio',
	accepts: ['text/*', 'application/json'],
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 2,
	env: 'main',
	ui: 'diff',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Text compare and diff checker — see what changed',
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
	summary: 'Read a JSON Web Token, check its signature with a secret or a public key, and see what’s weak about it.',
	keywords: ['jwt', 'json web token', 'decode jwt', 'bearer token', 'jwt debugger', 'verify jwt', 'claims', 'jwt secret key generator', 'jwt generator', 'jwt encoder', 'rs256', 'es256', 'hs256', 'eddsa', 'jwks', 'jwk', 'verify jwt with public key', 'id token', 'access token'],
	icon: 'ticket',
	mode: 'jwt',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'JWT decoder — read and verify a token, no upload',
		answer: 'Paste a JWT to read its header and payload, see issued and expiry times in your timezone, and check its signature with a shared secret, a public key, a certificate or a JWKS. You can also make tokens and strong secrets for tests. The token never leaves this device.',
		steps: ['Paste the token (a “Bearer …” header works too).', 'Read the decoded header, payload and expiry, and what could be better.', 'Enter the shared secret or the public key to check the signature.'],
		limits: ['It checks the signature with the key that you enter. It can’t fetch keys from an address, or ask whether a token was withdrawn.', 'Encrypted tokens (JWE) and signatures of the kind ES256K can’t be opened or checked.'],
		faq: [
			{ q: 'Is it safe to paste production tokens here?', a: 'Decoding happens entirely in your browser and nothing is sent anywhere. Still, treat live tokens like passwords.' },
			{ q: 'How long should a JWT secret be?', a: 'At least as long as the signature: 32 random bytes for HS256, 48 for HS384 and 64 for HS512. A word or a name can be guessed. “Make a strong secret” gives you one of the right length.' },
			{ q: 'Can others read what’s in my JWT?', a: 'Yes, everybody who has it. The signature only shows that nobody has changed it. So leave passwords and personal details out.' }
		]
	}
});

export const uuid = defineTool({
	...codecTab,
	id: 'dev.uuid',
	title: 'UUID generator',
	summary: 'Generate v4 or v7 UUIDs or compact sample IDs, up to 1,000 at a time.',
	keywords: ['uuid', 'guid', 'uuid v4', 'uuid v7', 'random id', 'unique id', 'bulk uuid', 'compact id', 'sample identifiers', 'sample ids', 'short id'],
	icon: 'fingerprint-pattern',
	temporary: true,
	mode: 'uuid',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'UUID generator — v4 and v7, up to 1,000 at once',
		answer: 'Generate UUIDs (v4 random or v7 time-ordered) with your device’s secure random generator — in bulk, upper or lower case, with or without hyphens.',
		steps: ['Pick v7 (sortable), v4 (random) or sample IDs for mock data.', 'Choose how many and the format.', 'Copy them all at once.']
	}
});

export const base64 = defineTool({
	...codecTab,
	id: 'dev.base64',
	title: 'Base64 encode & decode',
	summary: 'Encode text or files to Base64 and decode Base64 back — UTF-8 safe.',
	keywords: ['base64', 'base64 decode', 'base64 encode', 'data url', 'base64url', 'atob', 'btoa', 'mime types', 'mime labels'],
	icon: 'letter-text',
	mode: 'base64',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Base64 decode and encode — text and files',
		answer: 'Convert text to Base64 (standard or URL-safe) and back, turn files into data URLs, and save decoded binary as a file — all offline.',
		steps: ['Choose Encode or Decode.', 'Paste text, or pick a file to make a data URL.', 'Copy the result.']
	}
});

export const urlCodec = defineTool({
	...codecTab,
	id: 'dev.url',
	title: 'URL encode & decode',
	summary: 'Percent-encode text for URLs, decode %20-style strings and split a URL into parts.',
	keywords: ['url encode', 'url decode', 'percent encoding', 'encodeuricomponent', 'query string', 'urlencode', 'http status codes'],
	icon: 'link',
	mode: 'url',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'URL encoder and decoder — or split a URL into parts',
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
		title: 'MD5 and SHA-256 hash generator — SHA-1 and SHA-512 too',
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
	icon: 'code-xml',
	mode: 'html',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'HTML entity encoder and decoder — escape HTML online',
		answer: 'Escape text so it shows literally inside HTML, or decode named and numeric entities like &amp; and &#x1F371; back to characters.',
		steps: ['Choose Encode or Decode.', 'Paste your text or HTML.', 'Copy the result.']
	}
});

export const codec = defineTool({
	id: 'dev.codec',
	version: 1,
	title: 'Encode, decode & hash',
	summary: 'Text codes, Base64, URL, HTML entities, JWT, hashes, UUIDs and timestamps.',
	category: 'dev',
	keywords: ['base64', 'url encode', 'jwt decoder', 'sha256', 'md5', 'hash', 'uuid', 'unix timestamp', 'epoch', 'html entities', 'utf-8 hex', 'utf8', 'text to hex', 'binary text', 'octal bytes', 'ascii values', 'ascii table', 'base32', 'morse code', 'rot13'],
	icon: 'binary',
	kind: 'studio',
	temporary: true,
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'codec',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Encoder and decoder — Base64, URL, JWT, HTML and hashes',
		answer: 'Everyday developer conversions in one place — decode JWTs, Base64, URLs and timestamps, hash text and generate UUIDs, all offline.',
		steps: ['Pick a tab. Text codes includes UTF-8 hex, binary, octal, ASCII, Base32, Morse and ROT13.', 'Paste your input.', 'Copy the result.']
	}
});

const designer = {
	version: 1, kind: 'studio', category: 'dev', env: 'main', offlineReady: true, temporary: true,
	accepts: [], produces: ['text/css'], params: [], batch: 'none'
} satisfies Partial<ToolMeta>;

export const componentDesigner = defineTool({
	...designer,
	id: 'dev.component',
	title: 'CSS component designer',
	summary: 'Style a button or surface, including its states, individual corners and layered shadows.',
	keywords: ['css button generator', 'box shadow', 'css shadow generator', 'border radius', 'component styles', 'hover state', 'surface designer', 'button maker', 'card css'],
	icon: 'component',
	ui: 'component',
	seo: {
		title: 'CSS button generator — shadows, corners and hover states',
		answer: 'Design a button or card surface in the browser. Set separate colours and shadow layers for normal, hover, focused, pressed and disabled states, then copy the CSS.',
		steps: ['Pick a component and a state to preview.', 'Edit the colours, corners, padding and shadow layers. Check the text contrast.', 'Copy or download the stylesheet and apply the class to your own markup.'],
		limits: ['The preview simulates one state at a time. The generated styles do not implement actions or keyboard behaviour.']
	}
});

export const fluidScale = defineTool({
	...designer,
	id: 'dev.fluid-scale',
	title: 'Responsive type and spacing scale',
	summary: 'Design fluid text, spacing and grid tokens between two viewport sizes and export CSS.',
	keywords: ['fluid typography', 'responsive font size', 'css clamp calculator', 'font scale', 'spacing system', 'modular scale', 'grid generator', 'design tokens', 'rem'],
	icon: 'scaling',
	ui: 'fluid-scale',
	seo: {
		title: 'CSS clamp calculator — fluid type and spacing scale',
		answer: 'Calculate CSS clamp values for type and spacing, preview the sizes between viewport bounds and generate a matching column grid.',
		steps: ['Set minimum and maximum viewport, body and spacing sizes.', 'Choose a heading ratio and column count. Move the preview width to check the scale.', 'Export the CSS variables, type styles and grid.'],
		limits: ['Uses a 16 px reference and rem bounds to respect text preferences. Test actual pages with zoom and large text.']
	}
});

export const fontSpecimen = defineTool({
	...designer,
	id: 'dev.font-specimen',
	title: 'Local font specimen',
	summary: 'Compare two font files on your own text, try different scripts and export a PNG specimen.',
	keywords: ['font preview', 'font tester', 'compare fonts', 'typeface', 'typography', 'ttf', 'otf', 'woff2', 'font viewer', 'local font comparison'],
	icon: 'type',
	ui: 'font-specimen',
	accepts: ['font/ttf', 'font/otf', 'font/woff', 'font/woff2'],
	minFiles: 1,
	maxFiles: 2,
	produces: ['image/png'],
	seo: {
		title: 'Font preview — compare TTF, OTF and WOFF font files',
		answer: 'Test local TTF, OTF, WOFF or WOFF2 files in your browser without installing them or sending their names to a font service.',
		steps: ['Choose one or two fonts, together or in order.', 'Type your own sample or try a script and adjust size and direction.', 'Export a PNG labelled A and B. Clear the fonts when finished.'],
		limits: ['Up to 8 MB per file. The browser may substitute system glyphs for missing characters. Font files and their names are not saved.']
	}
});

export const color = defineTool({
	id: 'dev.color',
	version: 2,
	title: 'Colour converter & contrast checker',
	summary: 'HEX, RGB, HSL, HWB, OKLCH and CMYK — plus WCAG contrast with fixes that pass.',
	category: 'dev',
	keywords: ['color converter', 'hex to rgb', 'rgb to hex', 'hsl', 'oklch', 'cmyk', 'hsv', 'hsb', 'linear srgb', 'contrast checker', 'wcag', 'accessibility', 'a11y', 'color picker'],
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
		title: 'HEX to RGB converter — also HSL, CMYK and contrast',
		answer: 'Convert colours between HEX, RGB, linear sRGB, HSV (HSB), HSL, HWB, OKLCH, OKLab and CMYK, then check text against a background for WCAG AA and AAA — with the closest colours that pass.',
		steps: ['Type or pick a colour, such as #336699 or hsv(210 67% 60%).', 'Copy the format you need. HSV is for design tools, not CSS.', 'Set text and background colours to check contrast and apply a suggested fix.'],
		limits: ['CMYK values are a profile-free estimate; your printer’s colour profile decides the exact ink mix.'],
		faq: [{ q: 'What contrast do I need?', a: 'WCAG AA asks for 4.5:1 for normal text and 3:1 for large text (24 px, or 18.66 px bold) and for icons and UI controls. AAA raises text to 7:1 and 4.5:1.' }]
	}
});

export const timestamp = defineTool({
	id: 'dev.timestamp',
	version: 2,
	title: 'Timestamp & date converter',
	summary: 'Unix time ⇄ ISO 8601, RFC 2822 and any time zone — plus date differences, ISO weeks and working days.',
	category: 'dev',
	keywords: ['unix timestamp', 'epoch converter', 'timestamp to date', 'date to timestamp', 'iso 8601', 'rfc 2822', 'time zone converter', 'utc', 'ist', 'milliseconds', 'nanoseconds', 'date difference', 'days between dates', 'ISO week number', 'week range', 'working days calculator', 'business days', 'exclude holidays', 'weekdays'],
	icon: 'clock',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'timestamp',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Unix timestamp converter — epoch time to date and back',
		answer: 'Convert Unix timestamps (seconds, milliseconds, microseconds or nanoseconds) to readable dates in any time zone and back, and count the days, weekdays or hours between two dates.',
		steps: ['Paste a timestamp or a date — the format is detected for you.', 'Pick the time zones you care about.', 'Copy any format, or switch to Difference to compare two dates.', 'Use Weeks & working days for calendar dates and your own holiday exclusions.'],
		faq: [{ q: 'Seconds or milliseconds?', a: 'Up to 11 digits are read as seconds, 12–14 as milliseconds, 15–17 as microseconds and longer as nanoseconds. You can also choose the unit yourself.' }]
	}
});

export const cron = defineTool({
	id: 'dev.cron',
	version: 1,
	title: 'Cron expression explainer',
	summary: 'Turn cron schedules into plain English and see the next runs in your time zone.',
	category: 'dev',
	keywords: ['cron', 'crontab', 'cron expression', 'cron generator', 'cron parser', 'schedule', 'quartz', 'every 5 minutes', 'next run'],
	icon: 'calendar-clock',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'cron',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Cron expression explainer — plain English and next runs',
		answer: 'Paste a cron expression to read it in plain English and list its next run times in any time zone. Supports 5-field crontab, 6-field schedules with seconds, @daily-style shortcuts and Quartz extras like L, W and #.',
		steps: ['Type a cron expression or pick a preset.', 'Read the plain-English meaning and fix any highlighted field.', 'Check the next runs in the time zone your server uses.'],
		limits: ['When both day-of-month and day-of-week are set, classic cron runs on either — the explanation says so.'],
		faq: [{ q: 'Is the first field seconds or minutes?', a: 'With 5 fields it is minutes (Linux crontab, GitHub Actions, Kubernetes). With 6 fields the first is seconds (Quartz, Spring, node-cron).' }]
	}
});

export const base = defineTool({
	id: 'dev.base',
	version: 1,
	title: 'Number base converter',
	summary: 'Binary, octal, decimal, hex and base 36 — with two’s complement and a clickable bit view.',
	category: 'dev',
	keywords: ['binary to decimal', 'decimal to binary', 'hex to decimal', 'decimal to hex', 'octal', 'base converter', 'twos complement', 'bits', 'bigint'],
	icon: 'file-digit',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'base',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Binary to decimal converter — also hex and octal',
		answer: 'Convert whole numbers of any size between binary, octal, decimal, hexadecimal and any base from 2 to 36, see signed and unsigned two’s complement for 8 to 128 bits, and flip individual bits.',
		steps: ['Type a number (0x, 0o and 0b prefixes are understood).', 'Read it in every base at once.', 'Pick a bit width to see two’s complement and toggle bits.']
	}
});

export const jsonTypes = defineTool({
	id: 'dev.json-types',
	version: 1,
	title: 'JSON to types',
	summary: 'Generate TypeScript, Zod, JSON Schema, Go, Python, Rust, Kotlin, Swift or C# from JSON.',
	category: 'dev',
	keywords: ['json to typescript', 'json to interface', 'json to zod', 'json schema generator', 'json to go struct', 'json to pydantic', 'json to rust', 'json to kotlin', 'json to swift', 'json to c#', 'quicktype'],
	icon: 'braces',
	kind: 'studio',
	accepts: ['application/json'],
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'json-types',
	offlineReady: true,
	params: [],
	seo: {
		title: 'JSON to TypeScript, Go, Python, C# and more',
		answer: 'Paste JSON (or JSON Lines) and get ready-to-use types: TypeScript interfaces, Zod schemas, JSON Schema, Go structs, Pydantic models, Rust serde structs, Kotlin, Swift Codable and C# classes.',
		steps: ['Paste a JSON sample — several samples or JSON Lines give better optional fields.', 'Choose a language and a name for the root type.', 'Copy or download the code.'],
		faq: [{ q: 'How are optional fields detected?', a: 'Arrays of objects are merged: a key missing from some items becomes optional, and null values make a field nullable.' }]
	}
});

export const codeSnapshot = defineTool({
	id: 'dev.code-snapshot',
	version: 1,
	title: 'Code snapshot',
	summary: 'Turn a code snippet into a PNG with indentation, line wrapping and optional line numbers.',
	category: 'dev',
	keywords: ['code screenshot', 'code to image', 'code to png', 'snippet', 'source code', 'picture of code', 'text to image', 'code sharing'],
	icon: 'camera',
	kind: 'studio',
	temporary: true,
	accepts: ['text/*', 'application/json', 'application/xml', 'application/yaml', 'application/javascript'],
	produces: ['image/png'],
	batch: 'none',
	minFiles: 1,
	maxFiles: 1,
	env: 'main',
	ui: 'code-snapshot',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Code to image — turn source code into a PNG',
		answer: 'Create a readable PNG of source code without running it. Text stays on this device, including any links, and a local monospace font keeps indentation visible.',
		steps: ['Paste a snippet or open one UTF-8 text file.', 'Choose a light or dark background, wrapping and line numbers.', 'Review the full snippet, then download its PNG.'],
		limits: ['Tabs display as four spaces. For longer listings, make several snapshots.']
	}
});

export const format = defineTool({
	id: 'dev.format',
	version: 1,
	title: 'Code formatter & minifier',
	summary: 'Beautify or minify JavaScript, TypeScript, CSS, HTML, JSON, SQL, XML, YAML and more.',
	category: 'dev',
	keywords: ['code beautifier', 'prettier', 'js beautifier', 'minify js', 'minify css', 'html formatter', 'sql formatter', 'xml formatter', 'xml validator', 'xml well-formedness', 'yaml formatter', 'markdown formatter', 'graphql', 'uglify', 'terser', 'static html preview', 'css preview', 'code examples'],
	icon: 'code',
	kind: 'studio',
	temporary: true,
	accepts: ['text/plain', 'text/javascript', 'text/css', 'text/html', 'text/markdown', 'text/xml', 'application/json', 'application/xml', 'application/yaml', 'image/svg+xml'],
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'format',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Code formatter — beautify HTML, CSS, JavaScript and SQL',
		answer: 'Format code with Prettier (JavaScript, TypeScript, JSON, CSS, SCSS, Less, HTML, Vue, Markdown, YAML, GraphQL), SQL in 12 dialects and XML — or minify JavaScript, CSS, HTML, JSON, SQL and XML. Your code never leaves the browser.',
		steps: ['Paste code or drop a file — the language is detected from the file name.', 'Choose Format code or Minify, check XML, or explore a static preview and examples.', 'Copy the result or download it.'],
		faq: [{ q: 'Is it safe to paste private code?', a: 'Yes. Formatting runs in a background worker on your device; nothing is uploaded or logged.' }]
	}
});

const temporaryStudio = {
	version: 1,
	category: 'dev',
	kind: 'studio',
	temporary: true,
	batch: 'none',
	env: 'main',
	offlineReady: true
} as const;

export const semver = defineTool({
	...temporaryStudio,
	id: 'dev.semver',
	title: 'Version compatibility calculator',
	summary: 'Compare semantic versions, check dependency ranges and preview release increments.',
	keywords: ['semver', 'semantic versioning', 'version compare', 'npm range', 'version bump', 'prerelease', 'major minor patch', 'caret tilde'],
	icon: 'package',
	ui: 'semver',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Semver calculator — compare versions and npm ranges',
		answer: 'Compare two SemVer versions by precedence, check whether a candidate fits a dependency range and see the next versions without contacting a registry.',
		steps: ['Enter a candidate and a version to compare.', 'Enter a dependency range.', 'Review the parsed parts, comparison and increments.'],
		limits: ['These are version rules, not a guarantee that software will work together. Package names, tags and registry lookups are not supported.']
	}
});

export const curl = defineTool({
	...temporaryStudio,
	id: 'dev.curl',
	title: 'cURL to code',
	summary: 'Turn a cURL command into JavaScript, Python, PHP, Go, Java, C# or Ruby.',
	keywords: ['curl converter', 'curl to fetch', 'curl to python', 'curl to javascript', 'curl to requests', 'curl to php', 'curl to go', 'curl to java', 'copy as curl', 'convert curl command', 'http request code'],
	icon: 'terminal',
	ui: 'curl',
	accepts: [],
	maxFiles: 0,
	produces: ['text/plain'],
	params: [],
	seo: {
		title: 'cURL to code — convert cURL to fetch, Python and more',
		answer: 'Paste a cURL command to get the same request in seven languages. It reads headers, bodies, forms, files and sign-in options, and lists anything it can’t convert. The request is never sent.',
		steps: ['Paste a command from a terminal, or use Copy as cURL in your browser’s Network panel.', 'Choose a language. Replace tokens and passwords with placeholders before you share the code.', 'Read the notes under the code, then copy it.'],
		limits: ['Only the first request in a command is converted. Options that a language’s library can’t match are listed.', 'It understands quoting from Bash, Windows Command Prompt and PowerShell. Variables such as $TOKEN stay as they are for you to fill in.', 'It looks for secrets by name and format, so it can miss some.'],
		faq: [{ q: 'Is it safe to paste a command with a token?', a: 'The command is read in your browser and never sent or saved. Still, treat the token like a password, and replace it with a placeholder before you share the code.' }]
	}
});

export const query = defineTool({
	...temporaryStudio,
	id: 'dev.query',
	title: 'Query string builder',
	summary: 'Build an encoded query or link from ordered fields, including repeated and blank values.',
	keywords: ['query string', 'query parameters', 'url builder', 'urlsearchparams', 'utm builder', 'campaign fields', 'percent encoding'],
	icon: 'list-filter',
	ui: 'query-string',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Query string builder — add encoded parameters to a URL',
		answer: 'Prepare a query string or an HTTP or HTTPS link as plain text. Existing parameters and the fragment stay in place. Nothing opens or checks the destination.',
		steps: ['Optionally enter a base link.', 'Add and reorder name and value pairs, or choose campaign field names.', 'Review the plain query and copy the encoded text.']
	}
});

export const change = defineTool({
	...temporaryStudio,
	id: 'dev.change',
	title: 'Change description helper',
	summary: 'Turn your words into a Conventional Commits subject and a matching branch label.',
	keywords: ['conventional commit', 'commit message', 'git commit', 'branch name', 'branch label', 'breaking change'],
	icon: 'git-branch',
	ui: 'change',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Conventional Commits generator — message and branch name',
		answer: 'Format a change description as a commit subject and a branch label using just your words. No repository, account or AI service is needed.',
		steps: ['Choose a type and optional scope.', 'Describe the change and mark breaking changes.', 'Review the two suggestions and copy either one.']
	}
});

export const gitignore = defineTool({
	...temporaryStudio,
	id: 'dev.gitignore',
	title: 'Ignore file builder',
	summary: 'Combine small project templates and your own rules into a plain-text .gitignore file.',
	keywords: ['gitignore', '.gitignore', 'git ignore', 'ignore patterns', 'gitignore generator', 'ignore templates'],
	icon: 'file-x',
	ui: 'gitignore',
	accepts: ['text/plain'],
	minFiles: 1,
	maxFiles: 1,
	produces: ['text/plain'],
	params: [],
	seo: {
		title: '.gitignore generator — templates and your own rules',
		answer: 'Make a .gitignore from common build, editor and operating system patterns. Review the plain text before downloading a copy. No project is scanned or changed.',
		steps: ['Select templates.', 'Optionally paste rules or open a UTF-8 text file.', 'Review each pattern, then copy or download the file.']
	}
});

export const browser = defineTool({
	...temporaryStudio,
	id: 'dev.browser',
	title: 'Browser compatibility preview',
	summary: 'See which built-in features this browser exposes on the current page.',
	keywords: ['browser features', 'feature support', 'web api', 'webassembly', 'web workers', 'webcodecs', 'css grid'],
	icon: 'app-window',
	ui: 'browser-features',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Browser feature test — see what your browser supports',
		answer: 'See local browser feature support and what each feature is for. This preview does not identify your device, request permissions or contact other sites.',
		steps: ['Read the status beside each feature.', 'Check its description and the limits of feature detection.']
	}
});

export const shortcut = defineTool({
	...temporaryStudio,
	id: 'dev.shortcut',
	title: 'Keyboard shortcut preview',
	summary: 'See a shortcut while you hold it on a focused button, with no history.',
	keywords: ['keyboard shortcuts', 'key combination', 'modifier keys', 'key viewer', 'hotkey preview'],
	icon: 'keyboard',
	ui: 'shortcut',
	accepts: [],
	produces: [],
	params: [],
	seo: {
		title: 'Keyboard shortcut viewer — see the keys you press',
		answer: 'See the current key combination only while the shortcut button has focus. Nothing is recorded or saved. Keyboard navigation stays available.',
		steps: ['Focus the preview button.', 'Hold a combination on a physical keyboard.', 'Release a key or move focus to clear it.']
	}
});
