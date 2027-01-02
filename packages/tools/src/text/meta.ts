import { OFFICE_TYPES, type ToolMeta } from '@tiffin/core';
import { CASE_MODES } from '../lib/case-modes';
import { defineTool } from '../lib/util';

const textTypes = ['text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values'];

const textStudio = {
	version: 1,
	category: 'text',
	kind: 'studio',
	temporary: true,
	accepts: textTypes,
	produces: [],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	offlineReady: true,
	params: []
} satisfies Partial<ToolMeta>;

export const unicode = defineTool({
	...textStudio,
	id: 'text.unicode',
	title: 'Unicode inspector',
	summary: 'See grapheme boundaries, spaces, combining marks and the code points inside each character.',
	keywords: ['unicode inspector', 'code point', 'character info', 'grapheme clusters', 'unicode escapes', 'scripts', 'emoji', 'zero width spaces', 'invisible characters', 'nonprinting characters', 'unicode puzzle'],
	icon: 'scan-text',
	ui: 'unicode-inspector',
	seo: {
		title: 'Unicode inspector — see the code points in any text',
		answer: 'Inspect text locally, one grapheme at a time. See each code point in hexadecimal, decimal and JavaScript escape notation, with its character class and script.',
		steps: ['Paste a short sample, open a UTF-8 file or try the practice puzzle.', 'Compare the outlined groups. Markers identify spaces, controls and combining marks.', 'Read the individual values under each group. Offsets start at zero in UTF-16 units.'],
		limits: ['8 KB of UTF-8 text. Boundaries depend on your browser’s Unicode version. Less common scripts may show as Other.']
	}
});

export const repetition = defineTool({
	...textStudio,
	id: 'text.repetition',
	title: 'Repetition finder',
	summary: 'Find repeated words and phrases, count them and see examples in context.',
	keywords: ['repeated words', 'repeated phrases', 'word', 'word frequency', 'phrase frequency', 'duplicate words', 'overused words', 'repetition checker', 'writing'],
	icon: 'repeat',
	ui: 'repetition-finder',
	seo: {
		title: 'Repeated words finder — spot overused words and phrases',
		answer: 'Review recurring words and groups of two to six words in your own draft. Set a minimum character count, compare with or without case, and read original excerpts.',
		steps: ['Paste your writing or open a UTF-8 text file.', 'Choose the number of words and minimum length, then find repetitions.', 'Review the counts and the first three examples of each match.'],
		limits: ['Up to 64 KB. Phrases may overlap but do not cross punctuation or line breaks. Word boundaries follow your browser.']
	}
});

export const typing = defineTool({
	...textStudio,
	id: 'text.typing',
	title: 'Typing test',
	summary: 'Time your typing in English or Hindi. See speed, accuracy and key presses per hour.',
	keywords: ['typing speed test', 'wpm test', 'words per minute', 'hindi typing test', 'mangal typing', 'unicode hindi typing', 'inscript', 'keystrokes per hour', 'kdph', 'key depressions', 'typing practice', 'net speed'],
	icon: 'keyboard',
	ui: 'typing-test',
	accepts: [],
	maxFiles: 0,
	seo: {
		title: 'Typing test in English and Hindi — WPM and accuracy',
		answer: 'Time your typing in English or Hindi (Unicode Devanagari) with your own keyboard. See gross and net words per minute, accuracy and key presses per hour, with each formula shown.',
		steps: ['Choose a language, passage and time, or paste your own passage.', 'Type in the box. The clock starts with your first key and stops when time is up or the passage ends.', 'Check your speed and the words to review, then try again.'],
		limits: ['Exams count mistakes and key presses in their own ways, so this score won’t match a particular test.', 'Your own passage can have up to 10,000 characters. Nothing you type is saved.', 'Phone keyboards may suggest or correct words, which changes your result.'],
		faq: [
			{ q: 'Which Hindi keyboard does it need?', a: 'Any that types Unicode Devanagari, such as InScript or a phonetic input method. Older font-based layouts like Kruti Dev type different characters, so they won’t match.' },
			{ q: 'How is net speed worked out?', a: 'Gross speed is key presses ÷ 5 ÷ minutes. Net speed takes off one word for each mistake: a wrong, missed or extra word.' }
		]
	}
});

export const krutiDev = defineTool({
	...textStudio,
	id: 'text.krutidev',
	title: 'Kruti Dev and Unicode converter',
	summary: 'Turn Hindi typed in Kruti Dev into Unicode, or back. Word files keep their layout.',
	keywords: ['kruti dev to unicode', 'unicode to kruti dev', 'krutidev', 'kruti dev 010', 'devlys', 'devlys 010', 'hindi font converter', 'font converter', 'hindi converter', 'mangal converter', 'legacy hindi font', 'कृतिदेव', 'कृति देव', 'यूनिकोड', 'हिंदी फॉन्ट'],
	icon: 'languages',
	ui: 'krutidev',
	accepts: ['text/plain', OFFICE_TYPES.docx, OFFICE_TYPES.docm, OFFICE_TYPES.dotx, OFFICE_TYPES.dotm],
	produces: ['text/plain', OFFICE_TYPES.docx],
	seo: {
		title: 'Kruti Dev to Unicode and Unicode to Kruti Dev converter',
		answer: 'Paste Hindi typed in Kruti Dev 010 and get Unicode text that shows as Hindi on every device, or go the other way. In a Word file, only the parts in the old font change: English, tables and layout stay as they are.',
		steps: ['Paste your text, or open a Word (.docx) or text file.', 'Check the result. Mark English words or other parts that should stay as they are.', 'Copy the text, or download the converted file.'],
		limits: [
			'Covers Kruti Dev 010 and 011 and DevLys 010 and 040, in all their styles. Other versions, and fonts such as Chanakya, have other layouts, so they’re left alone.',
			'Pasted text doesn’t say which font it had, and Kruti Dev uses the same letters as English. Tiffin points out likely English, but only you can be sure. A Word file does say it.',
			'Some signs look the same in Kruti Dev: the colon and the visarga, and श and ष typed with Word’s curly quotes. The words around them decide, so check those signs.',
			'Kruti Dev text only looks right where that font is installed. Tiffin doesn’t include it.',
			'Word files in .docx format up to 50 MB, and text up to 300,000 characters. Convert an old .doc file with DOC to DOCX first.'
		],
		faq: [
			{ q: 'Why does my text look like “Hkkjr ljdkj”?', a: 'It was typed in Kruti Dev, a font that draws Hindi letters in place of English ones. Without the font you see the English letters. “Hkkjr ljdkj” is “भारत सरकार”.' },
			{ q: 'Which font does the Word file use afterwards?', a: 'Nirmala UI, which comes with Windows, unless you choose Mangal or Noto Sans Devanagari. The letters are set a little smaller, because Kruti Dev draws them small for their size.' },
			{ q: 'Can I still edit the text?', a: 'Yes. It becomes ordinary Hindi text that you can edit, search and send. In Word, tables, headers, footnotes and tracked changes stay where they were.' }
		]
	}
});

export const handwriting = defineTool({
	...textStudio,
	id: 'text.handwriting',
	title: 'Text to handwriting',
	summary: 'Turn typed English or Hindi text into handwriting-style pages. Save a PDF or PNG.',
	keywords: ['handwriting generator', 'text to handwriting converter', 'handwritten font', 'handwritten notes', 'typed text to handwriting', 'hindi handwriting', 'cursive writing', 'handwriting pdf'],
	icon: 'pen-line',
	ui: 'handwriting',
	accepts: ['text/plain', 'text/markdown'],
	produces: ['application/pdf', 'image/png', 'application/zip'],
	seo: {
		title: 'Text to handwriting converter — English and Hindi PDF',
		answer: 'Write or paste text in English or Hindi and see it as handwriting-style pages. Choose the paper, ink and size, then save a PDF or PNG pictures.',
		steps: ['Type or paste your text, or start with a sample.', 'Choose a writing style, ink and paper, and check each page.', 'Download all pages as a PDF, or one page as a PNG.'],
		limits: ['The writing is made by a computer from two fonts. Don’t use it for work that must be written by hand.', 'Up to 20 pages at a time. The styles cover Latin and Devanagari letters.', 'Pages are pictures, so their text can’t be searched or read aloud. Keep your typed copy too.']
	}
});

export const styled = defineTool({
	...textStudio,
	id: 'text.styled',
	title: 'Styled text converter',
	summary: 'Try decorative Unicode alphabets or restore their plain letters and digits.',
	keywords: ['fancy text', 'unicode fonts', 'bold text', 'monospace', 'circled letters', 'fullwidth', 'decorative text', 'restore plain text', 'text styles'],
	icon: 'sparkles',
	ui: 'styled-text',
	produces: ['text/plain'],
	seo: {
		title: 'Plain text converter — turn fancy letters back',
		answer: 'Preview five Unicode styles for A–Z, a–z and digits. Restore the supported styles to plain text for more accessible reading and searching.',
		steps: ['Type, paste or choose a UTF-8 text file.', 'Choose an alphabet or Plain text to reverse the styling.', 'Review the result, then copy it or download a text file.'],
		limits: ['Up to 64 KB. Joined characters, other scripts and punctuation are left alone. Decorative symbols can be hard to read with assistive technology.']
	}
});

export const caption = defineTool({
	...textStudio,
	id: 'text.caption',
	title: 'Caption formatter',
	summary: 'Tidy caption line breaks, make hashtags easier to read and remove repeats.',
	keywords: ['caption formatter', 'social media caption', 'instagram line breaks', 'newlines', 'readable hashtags', 'hashtag deduplication', 'camel case hashtags'],
	icon: 'hash',
	ui: 'caption-formatter',
	produces: ['text/plain'],
	seo: {
		title: 'Instagram caption formatter — line breaks and hashtags',
		answer: 'Prepare a caption locally. Adjust line spacing, capitalise hashtag words and keep only the first of each tag. No social account is connected and nothing is posted.',
		steps: ['Enter a caption or open a text file.', 'Choose line spacing and the hashtag options.', 'Check the preview before copying or saving it.'],
		limits: ['Up to 64 KB. Tags start at the beginning of a line or after whitespace. Use underscores or existing capitals to mark word breaks.']
	}
});

export const placeholder = defineTool({
	...textStudio,
	id: 'text.placeholder',
	title: 'Placeholder copy generator',
	summary: 'Fill a layout with original sample text, choosing the total words and paragraphs.',
	keywords: ['lorem ipsum', 'dummy text', 'filler text', 'sample paragraphs', 'placeholder text', 'sample copy', 'mock content'],
	icon: 'file-text',
	ui: 'placeholder-copy',
	accepts: [],
	maxFiles: 0,
	produces: ['text/plain'],
	seo: {
		title: 'Dummy text generator — sample English paragraphs',
		answer: 'Generate fictional English copy for a design without sending a prompt anywhere. Short scenes by the river fill the exact word and paragraph counts you choose.',
		steps: ['Set the total number of words and paragraphs.', 'Generate the text and check the spacing.', 'Copy the text or download a plain-text file.'],
		limits: ['1–3,000 words in 1–50 paragraphs, at least one word each. Longer examples reuse sentences.']
	}
});

export const list = defineTool({
	...textStudio,
	id: 'text.list',
	title: 'Text list extractor',
	summary: 'Collect email addresses, phone numbers, links, domains, IP addresses and more from a text.',
	keywords: ['extract list', 'extract links', 'extract emails', 'email addresses', 'email extractor', 'extract phone numbers', 'url list', 'url extractor', 'link extractor', 'extract domains', 'extract ip addresses', 'extract hashes', 'cve list', 'ioc extractor', 'indicators of compromise', 'defang', 'refang', 'hxxp', 'extract dates', 'hashtag list', 'deduplicate notes'],
	icon: 'list',
	ui: 'text-list',
	produces: ['text/plain'],
	seo: {
		title: 'Extract email addresses, links and dates from text',
		answer: 'Make a deduplicated list from notes you provide. Review the matching items in their original order before saving. No pages are visited and no addresses are contacted.',
		steps: ['Paste your own non-sensitive notes or open a UTF-8 file.', 'Select the categories to include and inspect the unique items.', 'Copy the reviewed list or download one item per line.'],
		limits: ['Up to 1 MB of text. Links with a login in them are left out, and dates are only found as YYYY-MM-DD.', 'File names and program code can look like domains, and version numbers like IP addresses. Look through the list before you use it.', 'This is not a redaction tool.'],
		faq: [{ q: 'Why do people write hxxp and [.] in addresses?', a: 'So that nobody opens a dangerous address in a report or a mail by accident. People who work in security read it like an ordinary one.' }]
	}
});

export const notepad = defineTool({
	id: 'text.notepad',
	version: 1,
	title: 'Private notepad',
	summary: 'Keep several notes in this browser, with search, export and import.',
	category: 'text',
	keywords: ['notes', 'notepad', 'online notepad', 'quick notes', 'write notes', 'scratchpad', 'memo pad', 'jot down', 'note taking', 'offline notepad', 'notes app'],
	icon: 'notepad-text',
	kind: 'studio',
	accepts: ['text/plain', 'text/markdown'],
	produces: ['text/plain', 'application/json'],
	batch: 'none',
	env: 'main',
	ui: 'notepad',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Private notepad — notes that stay in your browser',
		answer: 'Write several notes without an account. They save as you type, only in this browser on this device, and work offline. Search them, export a backup, import it in another browser, or delete them all.',
		steps: ['Write a note. Its first line becomes the title, and it saves as you type.', 'Pin the ones you use most, and search to find the rest.', 'Export all notes now and then. Import that file in another browser to move them.'],
		limits: ['Clearing browsing data or closing a private window deletes notes, and nobody can recover them. Safari can also remove them if you don’t open Tiffin for a week.', 'Tiffin on your Home Screen keeps notes longer, but it can’t see those in Safari. Export them in Safari, then import them in the app.', 'Notes aren’t encrypted. Anyone who can use this browser can read them.', 'Up to 500 notes of 100,000 characters each, and 5 million characters together.'],
		faq: [{ q: 'Will my notes appear on my other devices?', a: 'No. Nothing is uploaded, so each browser has its own notes. Export them, move the file and import it on the other device.' }]
	}
});

export const grammar = defineTool({
	...textStudio,
	id: 'text.grammar',
	title: 'Grammar checker',
	summary: 'Find English spelling and grammar mistakes, and choose which fixes to accept.',
	keywords: ['grammar check', 'spell check', 'spelling checker', 'spell checker', 'english grammar', 'proofread', 'proofreading', 'punctuation checker', 'grammar correction', 'spelling mistakes', 'fix grammar'],
	icon: 'spell-check',
	ui: 'grammar',
	accepts: ['text/plain', 'text/markdown'],
	packs: ['engine-grammar'],
	offlineReady: false,
	seo: {
		title: 'Grammar checker — check English without uploading it',
		answer: 'Find spelling, grammar and punctuation mistakes in English. The checker downloads once, when you ask for it, and then works offline. Accept or ignore each suggestion yourself.',
		steps: ['Paste your text and choose American, British, Indian, Australian or Canadian English.', 'Download the checker the first time. It shows the size before it starts.', 'Read each suggestion, then accept it or ignore it. Copy the text when you’re done.'],
		limits: ['English only. It misses some mistakes and can suggest wrong changes, so it can’t replace a careful read.', 'Up to 50,000 characters at a time. The first use downloads about 7.5 MB.', 'Names and new words are often marked as mistakes. Ignored words are forgotten when you leave.'],
		faq: [{ q: 'Who makes the checker?', a: 'It’s Harper, an open-source English checker from Automattic. It runs inside your browser, so your text isn’t sent to anyone.' }]
	}
});

export const count = defineTool({
	id: 'text.count',
	version: 2,
	title: 'Word counter',
	summary: 'Count words, characters, sentences and reading time — and check post limits.',
	category: 'text',
	keywords: ['word count', 'character counter', 'letter count', 'reading time', 'keyword density', 'tweet length', 'sms length', 'essay', 'meta description length', 'line count', 'paragraph count', 'writing statistics', 'platform counts', 'bluesky length', 'threads length'],
	icon: 'whole-word',
	kind: 'transform',
	accepts: textTypes,
	produces: ['text/plain'],
	batch: 'map',
	env: 'worker',
	ui: 'text',
	textInput: { name: 'text.txt', placeholder: 'Type or paste your text here…' },
	offlineReady: true,
	params: [
		{ id: 'readingWpm', label: 'Reading speed', type: 'number', default: 238, min: 50, max: 1000, unit: 'wpm', advanced: true },
		{ id: 'speakingWpm', label: 'Speaking speed', type: 'number', default: 150, min: 50, max: 400, unit: 'wpm', advanced: true },
		{ id: 'keywords', label: 'Keywords to list', type: 'number', default: 10, min: 0, max: 50, advanced: true },
		{ id: 'lineDetail', label: 'Line and paragraph detail', type: 'boolean', default: false, advanced: true, help: 'Count blank lines and show words and characters on the first 100 lines.' },
		{
			id: 'platforms', label: 'Platform counts', type: 'select', default: 'standard', advanced: true,
			options: [
				{ value: 'standard', label: 'Standard' },
				{ value: 'extended', label: 'Extended' },
				{ value: 'none', label: 'None' }
			],
			help: '“Extended” adds Bluesky and Threads estimates. “None” hides all limits, including in the report.'
		},
		{ id: 'keep', label: 'Keep the original text', type: 'boolean', default: false, advanced: true }
	],
	seo: {
		title: 'Word counter — characters, sentences and reading time',
		answer: 'Paste text to see words, characters (with and without spaces), sentences, paragraphs, reading and speaking time, top keywords and whether it fits X, LinkedIn, meta description and SMS limits — live, on your device.',
		steps: ['Type, paste or drop a .txt, .md or .csv file.', 'Read the live counts. Under More options, include line detail or change the platform counts.', 'Press “{tool}” to save a report, or just copy what you need.'],
		limits: ['Each nonblank line counts as one paragraph. A final line break ends the last line. Platform limits are estimates; services may weigh links, emoji or CJK differently.'],
		faq: [
			{ q: 'Does it count Hindi and other languages?', a: 'Yes. Words and characters are counted with your browser’s Unicode rules, so Devanagari, Tamil, Arabic, Chinese and emoji are handled correctly.' },
			{ q: 'How is reading time calculated?', a: 'At 238 words per minute (the average adult silent reading speed) and 150 words per minute for speaking. Change both under More options.' }
		]
	}
});

export const caseConvert = defineTool({
	id: 'text.case',
	version: 2,
	title: 'Case converter',
	summary: 'UPPER, lower, Title, Sentence, camelCase, snake_case and more.',
	category: 'text',
	keywords: ['uppercase', 'lowercase', 'title case', 'sentence case', 'capitalize', 'camelcase', 'PascalCase', 'snake case', 'kebab case', 'kebab-case', 'CONSTANT_CASE', 'change case', 'dot case', 'path case', 'url slug', 'slugify'],
	icon: 'type',
	kind: 'transform',
	accepts: textTypes,
	produces: textTypes,
	batch: 'map',
	env: 'worker',
	ui: 'text',
	textInput: { name: 'text.txt', placeholder: 'Type or paste text to convert…' },
	offlineReady: true,
	params: [
		{
			id: 'mode',
			label: 'Convert to',
			type: 'select',
			default: 'title',
			options: [...CASE_MODES]
		}
	],
	seo: {
		title: 'Case converter — uppercase, lowercase or title case',
		answer: 'Change text to UPPER, lower, Title or Sentence case, or create identifiers like camelCase, snake_case, dot.case, path/case and URL slugs.',
		steps: ['Type, paste or drop text files.', 'Pick a case and check the live preview.', 'Copy the result, or press “{tool}” to save files.'],
		limits: ['Identifier styles work line by line. Slugs remove Latin accents and apostrophes, keeping letters in other scripts. They are text, not live URLs.'],
		faq: [{ q: 'Does Title Case keep acronyms?', a: 'Yes. Words like NASA and iPhone keep their capitals, and short words such as “of” and “the” stay lower-case unless they start or end the title.' }]
	}
});

export const clean = defineTool({
	id: 'text.clean',
	version: 2,
	title: 'Clean & sort text',
	summary: 'Remove duplicate and empty lines, sort, find & replace, join or split lines.',
	category: 'text',
	keywords: ['remove duplicate lines', 'sort lines', 'alphabetical order', 'dedupe', 'find and replace', 'trim whitespace', 'remove empty lines', 'join lines', 'add prefix', 'number lines', 'remove line numbers', 'renumber', 'smart quotes', 'normalize punctuation', 'strip html tags', 'remove tags'],
	icon: 'wand-sparkles',
	kind: 'transform',
	accepts: textTypes,
	produces: textTypes,
	batch: 'map',
	env: 'worker',
	// Regular expressions can't be interrupted; heavy tools run alone and are stopped on cancel.
	heavy: true,
	heavyFrom: 100,
	ui: 'text',
	textInput: { name: 'lines.txt', placeholder: 'Paste a list — one item per line…' },
	offlineReady: true,
	params: [
		{ id: 'dedupe', label: 'Remove duplicate lines', type: 'boolean', default: true },
		{ id: 'removeEmpty', label: 'Remove empty lines', type: 'boolean', default: true },
		{ id: 'trim', label: 'Trim spaces at line ends', type: 'boolean', default: true },
		{
			id: 'sort',
			label: 'Sort',
			type: 'select',
			default: 'none',
			options: [
				{ value: 'none', label: 'Keep order' },
				{ value: 'az', label: 'A → Z' },
				{ value: 'za', label: 'Z → A' },
				{ value: 'natural', label: 'Natural (2 before 10)' },
				{ value: 'length', label: 'Shortest first' },
				{ value: 'length-desc', label: 'Longest first' },
				{ value: 'reverse', label: 'Reverse order' }
			]
		},
		{ id: 'find', label: 'Find', type: 'text', default: '', placeholder: 'Text to replace (optional)' },
		{ id: 'replace', label: 'Replace with', type: 'text', default: '', placeholder: 'Leave empty to delete', help: 'Use \\n for a new line and \\t for a tab.' },
		{ id: 'regex', label: 'Find is a regular expression', type: 'boolean', default: false, advanced: true, help: 'Use $1, $2 in “Replace with” for groups.' },
		{ id: 'matchCase', label: 'Match case when finding', type: 'boolean', default: false, advanced: true },
		{ id: 'ignoreCase', label: 'Ignore case for duplicates and sorting', type: 'boolean', default: false, advanced: true },
		{ id: 'stripTags', label: 'Remove HTML tags', type: 'boolean', default: false, advanced: true, help: 'Extract plain text without loading pages. Removes comments, scripts and styles. Not an HTML sanitiser.' },
		{ id: 'straightQuotes', label: 'Replace smart quotes with straight quotes', type: 'boolean', default: false, advanced: true },
		{ id: 'simplePunctuation', label: 'Simplify dashes and ellipses', type: 'boolean', default: false, advanced: true, help: 'Replace en and em dashes with a hyphen and … with three dots.' },
		{ id: 'stripNumbers', label: 'Remove line numbers', type: 'boolean', default: false, advanced: true, help: 'Remove a leading number, dot or parenthesis, and space before sorting.' },
		{ id: 'collapseSpaces', label: 'Collapse repeated spaces', type: 'boolean', default: false, advanced: true },
		{ id: 'prefix', label: 'Add before each line', type: 'text', default: '', placeholder: 'e.g. - ', advanced: true },
		{ id: 'suffix', label: 'Add after each line', type: 'text', default: '', placeholder: 'e.g. ,', advanced: true },
		{ id: 'number', label: 'Number the lines', type: 'boolean', default: false, advanced: true },
		{ id: 'numberStart', label: 'First line number', type: 'number', min: 0, max: 999999, default: 1, advanced: true, showIf: { param: 'number', equals: true } },
		{
			id: 'lines',
			label: 'Lines',
			type: 'select',
			default: 'keep',
			advanced: true,
			options: [
				{ value: 'keep', label: 'Keep lines' },
				{ value: 'join', label: 'Join into one line' },
				{ value: 'split', label: 'Split into lines' }
			]
		},
		{ id: 'separator', label: 'Separator', type: 'text', default: ', ', advanced: true, showIf: { param: 'lines', equals: ['join', 'split'] }, help: 'Joins lines with it, or splits text at it.' }
	],
	seo: {
		title: 'Remove duplicate lines and sort text alphabetically',
		answer: 'Tidy any list: remove duplicate and empty lines, trim spaces, sort A→Z or naturally, find & replace (with regular expressions), add prefixes or numbers, and join or split lines — all on your device.',
		steps: ['Paste a list or drop .txt, .md or .csv files.', 'Pick a sort order. More options can remove tags and old line numbers, straighten quotes or renumber the result.', 'Copy the result or press “{tool}” to save it.'],
		faq: [{ q: 'Can I remove duplicates without changing the order?', a: 'Yes. With “Keep order”, the first copy of every line stays where it was.' }]
	}
});

export const thread = defineTool({
	id: 'text.thread',
	version: 1,
	title: 'Thread splitter',
	summary: 'Split a long post into numbered parts without breaking emoji or links. Edit and copy each part.',
	category: 'text',
	keywords: ['split text', 'thread maker', 'thread generator', 'split tweets', 'tweet splitter', 'twitter thread', 'social media posts', 'bluesky', 'character limit', 'numbered posts'],
	icon: 'scroll-text',
	kind: 'studio',
	temporary: true,
	accepts: ['text/plain', 'text/markdown'],
	produces: [],
	batch: 'none',
	minFiles: 1,
	maxFiles: 1,
	env: 'main',
	ui: 'thread-splitter',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Thread maker — split a long post into numbered parts',
		answer: 'Prepare a numbered thread with your own character limit. Keep emoji and links together, edit posts in order and copy them without connecting a social account.',
		steps: ['Paste the full text or choose a plain text or Markdown file.', 'Set the character limit, including numbering, and split the thread.', 'Review and edit the posts, then copy individually or together.'],
		limits: ['Up to 300 posts per thread. Counting is by Unicode grapheme, not a particular platform’s rules. Links count at full length.']
	}
});

export const markdown = defineTool({
	id: 'text.markdown',
	version: 1,
	title: 'Markdown editor',
	summary: 'Write Markdown with a live preview, paste web pages as Markdown, and save as HTML, Word or PDF.',
	category: 'text',
	keywords: ['markdown editor', 'markdown preview', 'markdown viewer', 'md to html', 'markdown to pdf', 'markdown to word', 'md to docx', 'html to markdown', 'web page to markdown', 'readme editor', 'markdown outline', 'heading navigation', 'link list', 'table of contents'],
	icon: 'notebook-pen',
	kind: 'studio',
	accepts: ['text/markdown', 'text/plain', 'text/html'],
	produces: ['text/markdown', 'text/html', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'markdown',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Markdown editor — create and edit .md files online',
		answer: 'Write and preview Markdown in your browser, turn a web page or Google Doc into clean Markdown by pasting it, and save your document as Markdown, a web page, a Word file or a PDF — nothing is uploaded.',
		steps: ['Type Markdown, open a .md, .txt or .html file, or paste from a web page.', 'Check the preview. Open Outline & links to jump to a heading or read link destinations without visiting them.', 'Save as Markdown, HTML or a Word document, or press Print or PDF and choose “Save as PDF”.'],
		limits: ['Pictures from other sites aren’t shown in the preview, so nothing is fetched from them; saved HTML keeps them.', 'Word files keep headings, lists, tables, links and code; pictures become their descriptions.'],
		faq: [
			{ q: 'How do I make a PDF?', a: 'Press Print or PDF and pick “Save as PDF” (or “Microsoft Print to PDF”) as the printer — only the document is printed, without Tiffin around it.' },
			{ q: 'Can I convert HTML to Markdown?', a: 'Yes — open an .html file or paste from any web page, and it becomes Markdown. Turn off “Paste web pages as Markdown” to paste plain text instead.' }
		]
	}
});
