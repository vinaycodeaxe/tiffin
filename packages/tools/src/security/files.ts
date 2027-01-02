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

export const steganography = defineTool({
	id: 'security.stego',
	version: 1,
	title: 'Image steganography',
	summary: 'Hide a text or a small file in a picture, or look for what somebody hid in one.',
	category: 'security',
	keywords: ['hide text in image', 'steganography decoder', 'secret message', 'hidden data', 'lsb', 'bit planes', 'zsteg', 'stegsolve', 'png repair', 'ctf'],
	icon: 'layers',
	kind: 'studio',
	accepts: ['image/*'],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'stego',
	temporary: true,
	maxFiles: 1,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Steganography online: hide text in an image or decode it',
		answer: 'Hide a text or a small file in a picture, encrypted if you like, or look for hidden data in one. Your pictures stay on your device.',
		steps: ['Choose “Hide something” or “Look for something”, and add a picture.', 'To hide: enter a text or add a file, and set a passphrase if it’s private. Then save the PNG.', 'To look: read what was found, and go through the bit planes of each colour.'],
		limits: [
			'Send the picture as a file. WhatsApp, social networks and photo editors compress pictures, and that destroys what’s hidden.',
			'Steghide, F5 and OutGuess hide data in the compression of a JPEG. That can’t be seen or opened here.',
			'Finding nothing is no proof: encrypted data looks like noise.'
		],
		faq: [
			{ q: 'How much fits in a picture?', a: 'Three bits in each pixel. A picture of 1,000 by 1,000 pixels has room for about 375 KB, as much as a short novel.' },
			{ q: 'Can somebody tell that a picture holds something?', a: 'Not by looking, as no colour changes by more than one step of 255. Programs made for it can, so use a passphrase for anything private.' },
			{ q: 'How do I solve a steganography puzzle?', a: 'Open the picture under “Look for something”. Check data after its end, text beside it and the size in its header first, then the bit planes.' }
		]
	}
});

export const yaraTester = defineTool({
	id: 'security.yara',
	version: 1,
	title: 'YARA rule tester',
	summary: 'Write YARA rules, see mistakes as you type, and run them on files, a folder or a ZIP.',
	category: 'security',
	keywords: ['yara online', 'yara rules', 'yara-x', 'yar file', 'yara scanner', 'malware analysis', 'threat hunting', 'detection rules', 'pattern matching'],
	icon: 'scan-search',
	kind: 'studio',
	accepts: ['.yar', '.yara'],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'yara',
	temporary: true,
	maxFiles: 2000,
	offlineReady: true,
	params: [],
	seo: {
		title: 'YARA rule tester online: run rules, upload nothing',
		answer: 'Write or paste YARA rules, see mistakes at their line and run them on files, a folder or a ZIP. Your samples stay on your device.',
		steps: ['Paste your rules, open a .yar file or start with an example. Mistakes show at their line.', 'Add files, a folder or a ZIP, and run the rules.', 'Read which rules match and where, and save the results as CSV or JSON.'],
		limits: [
			'The engine is YARA-X 1.25, about 2 MB to download the first time. It follows YARA with a few differences, and has no “magic” or “cuckoo” module.',
			'Files of up to 256 MB, or 100 MB on a phone or tablet. A rule that takes more than 30 seconds for a file is stopped.',
			'The first 100 places of each pattern are listed.',
			'Safari can’t always end a rule at once. If your device stays busy after you stop one, close the tab.'
		],
		faq: [
			{ q: 'What is a YARA rule?', a: 'It describes a kind of file: the text or bytes to look for, and a condition that says when they count. People who study malware share such rules, but they can describe any file.' },
			{ q: 'Is my sample uploaded?', a: 'No. The rules run in this browser, offline too. Files in a ZIP are unpacked in memory only, also if it has a password.' },
			{ q: 'Does no match mean that a file is harmless?', a: 'No. It only means that these rules found nothing in it. An antivirus program knows far more, and can miss something as well.' },
			{ q: 'Why does a rule say “unknown identifier”?', a: 'Some programs give rules values of their own. Here they’re filename, filepath and extension. With the yara command, set them with -d.' }
		]
	}
});

export const hashIdentifier = defineTool({
	id: 'security.hash-kind',
	version: 1,
	title: 'Hash identifier',
	summary: 'See what kind a hash may be, where it’s used, and whether it still keeps passwords well.',
	category: 'security',
	keywords: ['hash type', 'hash analyzer', 'identify hash', 'what hash is this', 'hash checker', 'hashid', 'bcrypt', 'ntlm', 'md5 or sha1', 'shadow file', 'htpasswd', 'ctf'],
	icon: 'hash',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'hash-kind',
	temporary: true,
	maxFiles: 0,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Hash identifier online: what type of hash is this?',
		answer: 'Paste a hash or a list of them. See what kind each may be and why, and whether it’s still a good choice for passwords. Nothing is sent or looked up.',
		steps: ['Paste a hash, or a list with one on each line. Lines of /etc/shadow, .htpasswd and checksum files work as well.', 'Read which kind it is. If several fit, the most common one comes first.', 'Look at its settings, such as the rounds, and at what OWASP advises today.'],
		limits: [
			'Many kinds have the same length. Then it’s a guess, and where you found the hash tells you more.',
			'It doesn’t look for the text or password behind a hash.',
			'Up to 5,000 lines at once.'
		],
		faq: [
			{ q: 'How can I tell MD5 from NTLM?', a: 'Not by looking, as both have 32 hexadecimal digits. MD5 mostly comes from websites and checksums, and NTLM from Windows.' },
			{ q: 'Can a hash be turned back into the text?', a: 'No. It can only be compared with the hash of a guess. That’s why a fast hash doesn’t protect short or common passwords.' },
			{ q: 'Which hash should I use for passwords?', a: 'OWASP advises Argon2id, then scrypt, and bcrypt or PBKDF2 where those are missing. MD5, SHA-1 and SHA-256 are too fast for passwords.' },
			{ q: 'What does $2b$12$ mean?', a: '2b is the version of bcrypt, and 12 is the cost, so it took 4,096 rounds. The next 22 letters are the salt, and the rest is the hash.' }
		]
	}
});
