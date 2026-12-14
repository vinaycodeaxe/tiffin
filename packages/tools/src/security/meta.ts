import { defineTool } from '../lib/util';

export const password = defineTool({
	id: 'security.password',
	version: 1,
	title: 'Password generator',
	summary: 'Strong passwords and memorable passphrases, with a strength check.',
	category: 'security',
	keywords: ['random password', 'passphrase', 'diceware', 'strong password', 'strength', 'generator'],
	icon: 'key-round',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'password',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Generate strong random passwords and easy-to-type passphrases using your device’s secure random generator — nothing is ever sent or stored.',
		steps: ['Choose password or passphrase.', 'Adjust length and characters.', 'Copy — and paste it into your password manager.']
	}
});

export const encrypt = defineTool({
	id: 'security.encrypt',
	version: 1,
	title: 'Encrypt files',
	summary: 'Lock any file with a passphrase (age format, interoperable).',
	category: 'security',
	keywords: ['encrypt', 'password protect file', 'age', 'secure', 'lock file', 'aes'],
	icon: 'shield-check',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/x-age-encrypted'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	offlineReady: true,
	params: [{ id: 'passphrase', label: 'Passphrase', type: 'password', default: '', secret: true, required: true, help: 'Share it separately from the file. Use 4+ random words.' }],
	seo: {
		answer: 'Encrypt any file with a passphrase using the open age format — decrypt it here or with the age command-line tool.',
		steps: ['Drop files.', 'Enter a strong passphrase.', 'Press Run to get .age files.'],
		faq: [{ q: 'Can I decrypt without Tiffin?', a: 'Yes. Files use the standard age format, so `age -d file.age` works too.' }]
	}
});

export const decrypt = defineTool({
	id: 'security.decrypt',
	version: 1,
	title: 'Decrypt files',
	summary: 'Open .age files encrypted with a passphrase.',
	category: 'security',
	keywords: ['decrypt', 'age', 'unlock file', 'open encrypted'],
	icon: 'shield-ellipsis',
	kind: 'transform',
	accepts: ['application/x-age-encrypted'],
	produces: ['*/*'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	offlineReady: true,
	params: [{ id: 'passphrase', label: 'Passphrase', type: 'password', default: '', secret: true, required: true }],
	seo: {
		answer: 'Decrypt passphrase-protected .age files on your device.',
		steps: ['Drop .age files.', 'Enter the passphrase.', 'Press Run.']
	}
});

export const scrub = defineTool({
	id: 'security.scrub',
	version: 1,
	title: 'Remove hidden metadata',
	summary: 'Strip authors, company, edit history and GPS from PDFs, Word, Excel, PowerPoint and photos.',
	category: 'security',
	keywords: ['metadata remover', 'remove author', 'document properties', 'exif', 'gps', 'track changes author', 'docx metadata', 'pdf metadata', 'anonymize', 'privacy', 'scrub'],
	icon: 'shield',
	kind: 'transform',
	accepts: [
		'application/pdf',
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		'image/jpeg',
		'image/png',
		'image/webp'
	],
	produces: [
		'application/pdf',
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		'image/jpeg',
		'image/png',
		'image/webp'
	],
	batch: 'map',
	env: 'worker',
	ui: 'scrub',
	offlineReady: true,
	memoryFactor: 4,
	params: [{ id: 'keepColor', label: 'Keep photo colour profiles', type: 'boolean', default: true, advanced: true }],
	seo: {
		answer: 'See what your files reveal — author and company names, who edited and commented, editing time, revision IDs, thumbnails, PDF producer and XMP data, photo GPS — then save clean copies. Nothing is uploaded.',
		steps: ['Drop PDFs, Word, Excel or PowerPoint files, or photos.', 'Review what was found in each file.', 'Press Run to save clean copies with the same names.'],
		limits: ['Visible content is never changed: names typed into the document text, headers or slides stay. Password-protected PDFs need unlocking first.', 'Comments and tracked changes stay, but their author names become “Author”.'],
		faq: [{ q: 'Is this the same as Word’s “Inspect Document”?', a: 'Similar: it removes document properties, personal information, editing-session IDs and thumbnails — and works the same for PDFs and photos, on any device.' }]
	}
});

export const checksum = defineTool({
	id: 'security.checksum',
	version: 1,
	title: 'File checksum',
	summary: 'SHA-256, SHA-512, SHA-1, MD5, BLAKE3 — verify downloads.',
	category: 'security',
	keywords: ['hash', 'sha256', 'md5', 'checksum', 'verify download', 'integrity', 'blake3'],
	icon: 'fingerprint-pattern',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['text/plain'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{
			id: 'algorithm',
			label: 'Algorithm',
			type: 'select',
			default: 'sha256',
			options: [
				{ value: 'sha256', label: 'SHA-256' },
				{ value: 'sha512', label: 'SHA-512' },
				{ value: 'sha1', label: 'SHA-1' },
				{ value: 'md5', label: 'MD5' },
				{ value: 'blake3', label: 'BLAKE3' }
			]
		},
		{ id: 'expected', label: 'Compare with', type: 'text', default: '', placeholder: 'Paste the published hash (optional)' },
		{ id: 'keep', label: 'Keep the original file', type: 'boolean', default: true }
	],
	seo: {
		answer: 'Compute file hashes of any size by streaming them on your device, and check them against a published checksum.',
		steps: ['Drop files (multi-GB is fine).', 'Pick an algorithm and paste the expected hash if you have it.', 'Press Run.']
	}
});

export const totp = defineTool({
	id: 'security.totp',
	version: 1,
	title: '2FA code generator',
	summary: 'Live TOTP codes from a secret key, otpauth:// link or QR — like an authenticator app.',
	category: 'security',
	keywords: ['2fa', 'totp', 'otp', 'authenticator', 'google authenticator', 'two factor', 'mfa', 'one-time password', 'hotp', 'otpauth'],
	icon: 'timer',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'totp',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Generate the 6-digit two-factor codes for any account from its secret key, otpauth:// link or QR code (including Google Authenticator exports) — calculated on your device with nothing stored unless you choose to.',
		steps: ['Paste the secret key or link, or scan the QR code.', 'Copy the live code before the countdown runs out.', 'Optionally remember the accounts on this device.'],
		limits: ['Codes depend on this device’s clock being right.', 'Keep a dedicated authenticator app or password manager for important accounts.'],
		faq: [
			{ q: 'Are my secret keys uploaded?', a: 'No. Codes are computed with your browser’s built-in cryptography, and keys are kept only in this tab unless you turn on “Remember on this device”.' },
			{ q: 'Can I move accounts out of Google Authenticator?', a: 'Yes — use its “Transfer accounts” export, then scan that QR code here.' }
		]
	}
});

export const note = defineTool({
	id: 'security.note',
	version: 1,
	title: 'Encrypted note',
	summary: 'Share a secret as a self-contained encrypted link — optionally with a passphrase.',
	category: 'security',
	keywords: ['encrypted note', 'secret link', 'private message', 'password share', 'one time secret', 'privnote', 'self destruct', 'aes', 'end to end'],
	icon: 'notebook-pen',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'note',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Turn a password, address or private message into an encrypted link. The note is locked with AES-256 inside the link itself — no server ever stores it — and can also require a passphrase.',
		steps: ['Write the note.', 'Optionally add a passphrase to share separately.', 'Copy the link and send it; the recipient opens it here and it decrypts on their device.'],
		limits: ['Anyone who has the full link (and the passphrase, if you set one) can read the note.', 'Links can’t expire or self-destruct, because nothing is stored on a server.'],
		faq: [
			{ q: 'Is the note sent to a server?', a: 'No. Everything is in the part of the link after “#”, which browsers never send to websites. The page decrypts it locally.' },
			{ q: 'Why add a passphrase?', a: 'Chat apps, email and browser history keep links. With a passphrase shared another way (say, by phone), the link alone is useless.' }
		]
	}
});
