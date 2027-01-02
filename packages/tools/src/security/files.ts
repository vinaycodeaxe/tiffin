/** Tools that look at the bytes inside of files. */
import { defineTool } from '../lib/util';

export const hexEditor = defineTool({
	id: 'security.hex',
	version: 1,
	title: 'Hex editor',
	summary: 'See and change the bytes of any file, and find text, pictures and archives inside it.',
	category: 'security',
	keywords: ['hex viewer', 'binary editor', 'bin file', 'hexdump', 'xxd', 'strings', 'entropy', 'file carving', 'magic bytes', 'compare binary files', 'hex to file', 'ctf'],
	icon: 'file-digit',
	kind: 'studio',
	accepts: ['*/*'],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'hex',
	temporary: true,
	maxFiles: 1,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Hex editor online: view and edit any file, no upload',
		answer: 'Open a file of any kind and size as hex and text. Search it, change bytes and save a copy. The file stays on your device.',
		steps: ['Open a file, or start empty.', 'Click a byte to see what it means, or search for text, hex or a pattern.', 'Change bytes if you like, and save a copy. Your own file is never changed.'],
		limits: [
			'The file is read in pieces, so its size hardly matters. Searches go through all of it, about 100 MB each second on a laptop.',
			'Lists show the first 100,000 places. Up to 1 MB can be copied at once, and larger parts can be saved.',
			'Chinese, Japanese and Korean text is listed only if it is stored as UTF-8.'
		],
		faq: [
			{ q: 'How do I open a BIN file?', a: 'Open it here like any other file. BIN only means bytes. “Files inside” shows whether it holds something known, such as a picture or an archive.' },
			{ q: 'Can I get a file out that’s hidden in another one?', a: 'Yes, if its format is known. “Files inside” finds about 60 of them, such as PNG, ZIP, PDF and programs, and saves each one on its own.' },
			{ q: 'What does the randomness curve show?', a: 'Where bytes look like chance, they’re compressed or encrypted. Text and tables are lower, and empty parts are at the bottom. It can’t tell compressed from encrypted data.' },
			{ q: 'How do I turn hex into a file?', a: 'Press “Start empty”, paste the hex into the file and save a copy. Output of xxd and hexdump works too.' }
		]
	}
});
