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
		title: 'Strong password generator — random or easy to remember',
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
	icon: 'lock',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/x-age-encrypted'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	heavyFrom: 300,
	memory: 150,
	offlineReady: true,
	params: [{ id: 'passphrase', label: 'Passphrase', type: 'password', default: '', secret: true, required: true, help: 'Share it separately from the file. Use 4+ random words.' }],
	seo: {
		title: 'Encrypt a file with a password — free, no upload',
		answer: 'Encrypt any file with a passphrase using the open age format — decrypt it here or with the age command-line tool.',
		steps: ['Drop files.', 'Enter a strong passphrase.', 'Press “{tool}” to get .age files.'],
		limits: ['Each file becomes a separate passphrase-protected .age file, not an encrypted note link, ZIP or PDF password. The output name includes the original file name.', 'Encryption does not sign a file or verify its author. Keep the passphrase separately; it cannot be recovered here.'],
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
	icon: 'lock-open',
	kind: 'transform',
	accepts: ['application/x-age-encrypted'],
	produces: ['*/*'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	heavyFrom: 300,
	memory: 150,
	offlineReady: true,
	params: [{ id: 'passphrase', label: 'Passphrase', type: 'password', default: '', secret: true, required: true }],
	seo: {
		title: 'Open .age files — decrypt them with a passphrase',
		answer: 'Decrypt passphrase-protected .age files on your device.',
		steps: ['Drop .age files.', 'Enter the passphrase.', 'Press “{tool}”.'],
		limits: ['Passphrase-based age files only, not recipient-key files, encrypted note links, ZIPs or PDFs. No passphrase recovery.', 'Successful decryption does not establish who sent the file or whether its contents are safe.']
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
		title: 'Remove metadata from PDF, Word, Excel and photos',
		answer: 'See what your files reveal — author and company names, who edited and commented, editing time, revision IDs, thumbnails, PDF producer and XMP data, photo GPS — then save clean copies. Nothing is uploaded.',
		steps: ['Drop PDFs, Word, Excel or PowerPoint files, or photos.', 'Review what was found in each file.', 'Press “{tool}” to save clean copies with the same names.'],
		limits: ['Visible content is never changed: names typed into the document text, headers or slides stay. Password-protected PDFs need unlocking first.', 'Comments and tracked changes stay, but their author names become “Author”.', 'Some things are listed but stay in the file, such as speaker notes, hidden sheets and links to other files. Remove them in the app that made the file. Names in drawings, and what add-ins store in a file, can’t be found.', 'Cleaning a file breaks its digital signature. Keep the signed original.'],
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
	memory: 50,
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
		{ id: 'expected', label: 'Compare with', type: 'text', default: '', placeholder: 'Paste the published hash (optional)', help: 'Use a trusted hexadecimal digest for the same algorithm. A match does not verify a signature, identify the author or show that a file is safe.' },
		{ id: 'keep', label: 'Keep the original file', type: 'boolean', default: true }
	],
	seo: {
		title: 'File checksum calculator — SHA-256, MD5 and BLAKE3',
		answer: 'Compute file hashes of any size by streaming them on your device, and check them against a published checksum.',
		steps: ['Drop files (multi-GB is fine).', 'Pick an algorithm and paste the expected hash if you have it.', 'Press “{tool}”.'],
		limits: ['Prefer SHA-256, SHA-512 or BLAKE3. MD5 and SHA-1 are for comparison with legacy checksums only.']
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
		title: '2FA code generator — TOTP from a secret key or QR',
		answer: 'Generate the 6-digit two-factor codes for any account from its secret key, otpauth:// link or QR code (including Google Authenticator exports) — calculated on your device with nothing stored unless you choose to.',
		steps: ['Paste the secret key or link, or scan the QR code.', 'Copy the live code before the countdown runs out.', 'Optionally remember the accounts on this device.'],
		limits: ['Codes depend on this device’s clock being right.', 'Keep a dedicated authenticator app or password manager for important accounts.'],
		faq: [
			{ q: 'Are my secret keys uploaded?', a: 'No. Codes are computed with your browser’s built-in cryptography, and keys are kept only in this tab unless you turn on “Remember these accounts on this device”.' },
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
		title: 'Encrypted note — send a password or secret as a link',
		answer: 'Turn a password, address or private message into an encrypted link. The note is locked with AES-256 inside the link itself — no server ever stores it — and can also require a passphrase.',
		steps: ['Write the note.', 'Optionally add a passphrase to share separately.', 'Copy the link and send it; the recipient opens it here and it decrypts on their device.'],
		limits: ['Only Tiffin note links, not .age files or password-protected documents. A note is not signed and does not verify the sender.', 'Anyone who has the full link (and the passphrase, if you set one) can read the note.', 'Links can’t expire or self-destruct, because nothing is stored on a server.'],
		faq: [
			{ q: 'Is the note sent to a server?', a: 'No. Everything is in the part of the link after “#”, which browsers never send to websites. The page decrypts it locally.' },
			{ q: 'Why add a passphrase?', a: 'Chat apps, email and browser history keep links. With a passphrase shared another way (say, by phone), the link alone is useless.' }
		]
	}
});

export const inspect = defineTool({
	id: 'security.file-type',
	version: 1,
	title: 'File type inspector',
	summary: 'Compare the name, declared MIME type and file header. See the exact byte count.',
	category: 'security',
	keywords: ['file inspector', 'identify file', 'mime type', 'file signature', 'extension mismatch', 'magic bytes', 'file size', 'image dimensions'],
	icon: 'search',
	kind: 'studio',
	accepts: ['*/*'],
	maxFiles: 1,
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'file-type',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'File type checker — identify a file by its header',
		answer: 'Compare three clues about a file’s format on your device, without opening it in another app or relying on its name alone.',
		steps: ['Choose a file or paste one.', 'Compare the extension and the type supplied by your browser with the first bytes.', 'Check any mismatch before using the file.'],
		limits: ['A header is not proof of file contents or safety. This is not a malware scan.', 'Some containers hold several formats. Text and incomplete headers can be inconclusive.']
	}
});

export const redactText = defineTool({
	id: 'security.text-redactor',
	version: 1,
	title: 'Text redactor',
	summary: 'Review possible personal details and mark passages to remove from a plain-text copy.',
	category: 'security',
	keywords: ['redact text', 'PII', 'hide email', 'phone number', 'personal information', 'black out text', 'text privacy'],
	icon: 'eraser',
	kind: 'studio',
	accepts: ['text/plain'],
	maxFiles: 1,
	produces: ['text/plain'],
	batch: 'none',
	env: 'main',
	ui: 'text-redactor',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Redact text online — hide emails and phone numbers',
		answer: 'Make a plain-text copy with selected passages replaced. Review automatic suggestions, dismiss false matches and add your own selections.',
		steps: ['Paste your text or choose a UTF-8 text file.', 'Find suggestions, then select any other text and mark it.', 'Prepare the copy, check the text and remaining suggestions, then download it.'],
		limits: ['Suggestions can be wrong and miss names or other private details. Review the whole copy.', 'Use plain text, not formatted documents. The copy uses UTF-8 and line feeds.']
	}
});

export const privacyCtf = defineTool({
	id: 'security.privacy-ctf',
	version: 1,
	title: 'Privacy mini-CTF',
	summary: 'Practise spotting personal details in a fictional screenshot and spreadsheet.',
	category: 'security',
	keywords: ['privacy quiz', 'privacy challenge', 'privacy mini ctf', 'privacy game', 'personal information', 'spot PII', 'practice', 'capture the flag'],
	icon: 'flag',
	kind: 'studio',
	accepts: [],
	produces: ['image/png'],
	batch: 'none',
	env: 'main',
	ui: 'privacy-ctf',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Privacy mini-CTF — spot personal details before sharing',
		answer: 'Try two short privacy puzzles with invented examples. Pick what to cover before sharing, see explanations and make a score-only PNG. No files, accounts or public leaderboard.',
		steps: ['Inspect each fictional scene and mark the personal details.', 'Use a hint if needed and check your choices locally.', 'Replay or download just your score.'],
		limits: ['These examples are for practice. Real files may contain other details too.']
	}
});

export const har = defineTool({
	id: 'security.har',
	version: 1,
	title: 'HAR cleaner',
	summary: 'Remove cookies, tokens and sent data from a browser’s network recording before you share it.',
	category: 'security',
	keywords: ['HAR file sanitizer', 'har sanitizer', 'sanitize har', 'har file', 'http archive', 'network log', 'remove session cookies', 'redact har', 'support ticket', 'devtools export'],
	icon: 'brush-cleaning',
	kind: 'studio',
	accepts: ['application/har+json'],
	maxFiles: 1,
	produces: ['application/har+json'],
	batch: 'none',
	env: 'main',
	ui: 'har',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'HAR file sanitizer — remove cookies and tokens',
		answer: 'A HAR file can let someone sign in as you. This removes cookies, sign-in headers, codes in addresses that look like tokens, and everything you sent. Then it looks for copies of those values in the rest of the file. It shows what was removed, and what you should still check.',
		steps: ['Choose the .har file you saved from your browser’s Network panel.', 'Leave received data out unless the person helping you needs it.', 'Look through the lists of what’s left, and search for each of your names, your email and your account numbers. Remove what others shouldn’t see, then download the copy.'],
		limits: ['Automatic cleaning can miss secrets, such as short codes in addresses, page titles and text. Check the file yourself before sharing it.', 'It can miss copies of values that are short or look ordinary, such as words, dates and numbers. Search for a PIN or a simple password yourself.', 'Names of websites stay, even private ones. Other personal details stay unless you enter them.', 'Up to 50 MB. A large recording needs a computer rather than a phone.'],
		faq: [{ q: 'I already shared a HAR file. What should I do?', a: 'Sign out of the sites in it, everywhere if they offer that, and change any password you typed while recording. Then ask the person to delete the file.' }]
	}
});

export const certificate = defineTool({
	id: 'security.certificate',
	version: 1,
	title: 'SSL certificate decoder',
	summary: 'See the names, dates, key and fingerprints in a PEM or DER certificate, chain or request.',
	category: 'security',
	keywords: ['certificate decoder', 'decode ssl certificate', 'x509', 'x.509 decoder', 'pem decoder', 'csr decoder', 'tls certificate', 'crt file', 'cer file', 'der to pem', 'pem to der', 'certificate expiry date', 'certificate chain order', 'certificate fingerprint'],
	icon: 'certificate',
	kind: 'studio',
	accepts: ['application/x-pem-file', 'application/pkix-cert', 'application/x-x509-ca-cert', 'application/pkcs10', 'application/x-pkcs7-certificates'],
	maxFiles: 10,
	produces: ['application/x-pem-file', 'application/pkix-cert'],
	batch: 'none',
	env: 'main',
	ui: 'certificate',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'SSL certificate decoder — PEM, DER, chains and CSR',
		answer: 'Read certificates, chains and signing requests on your device. See the sites they cover, when they end, the key, the fingerprints and whether each signature matches the next certificate. No website is contacted.',
		steps: ['Paste a certificate or choose .pem, .crt, .cer, .der, .csr or .p7b files.', 'Check the dates, the names it covers and any warnings.', 'For a chain, see whether the order is right and download it in the order a server needs.'],
		limits: ['Reading a certificate doesn’t prove it’s trusted. It can’t tell whether the issuer has cancelled it or whether a site really uses it.', 'Password-protected .pfx and .p12 files aren’t opened, because they usually hold a private key.', 'Never paste a private key into a website. If you do it here, it’s removed from the page and not kept.'],
		faq: [{ q: 'Can it check the certificate on my website?', a: 'No, because it never contacts a site. Save the certificate from your browser’s site information, or run openssl s_client, and open that file here.' }]
	}
});

export const cleanLink = defineTool({
	id: 'security.clean-link',
	version: 1,
	title: 'Tracking link cleaner',
	summary: 'Choose which known tracking fields to remove from a link without visiting it.',
	category: 'security',
	keywords: ['clean link', 'URL cleaner', 'remove tracking parameters', 'strip UTM', 'fbclid', 'gclid', 'query string', 'privacy'],
	icon: 'link',
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'clean-link',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Remove tracking from a link — UTM, fbclid and gclid',
		answer: 'Remove selected tracking parameters from an HTTP or HTTPS link while keeping the other query fields and fragment exactly as entered.',
		steps: ['Paste one complete link.', 'Select individual tracking fields to remove.', 'Review and copy the result. Tiffin does not open it.'],
		limits: ['Suspected signed or ambiguous links are left alone. Signatures and trackers cannot always be recognised.', 'A changed link may behave differently. Avoid changing links used for access or payments.']
	}
});

export const spreadsheet = defineTool({
	id: 'security.spreadsheet',
	version: 1,
	title: 'Spreadsheet privacy review',
	summary: 'Count hidden sheets, rows, columns, filters and comments in an XLSX without revealing cell contents.',
	category: 'security',
	keywords: ['Excel privacy', 'inspect XLSX', 'hidden sheets', 'hidden rows', 'hidden columns', 'filter', 'comments', 'very hidden'],
	icon: 'table',
	kind: 'studio',
	accepts: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
	maxFiles: 1,
	produces: [],
	batch: 'none',
	env: 'main',
	ui: 'spreadsheet-privacy',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Find hidden sheets, rows and comments in Excel',
		answer: 'Review what may be out of sight in an Excel workbook. The tool reads stored visibility and comment records without evaluating formulas or editing the file.',
		steps: ['Choose an unencrypted .xlsx file.', 'Review the counts across all worksheets.', 'Open the original in a spreadsheet editor to decide what to remove before sharing.'],
		limits: ['Counts are not a clearance to share. Formatting, drawings, external data and pivot caches are outside this check.', 'Only standard XLSX files with up to 200 worksheets are supported. Large or inaccessible parts stop the review.']
	}
});

export const mask = defineTool({
	id: 'security.mask',
	version: 1,
	title: 'Structured data masker',
	summary: 'Drop fields or replace repeated values consistently in a CSV or JSON copy.',
	category: 'security',
	keywords: ['mask CSV', 'mask JSON', 'remove columns', 'redact data', 'pseudonymise', 'PII', 'JSON paths', 'privacy'],
	icon: 'eye-off',
	kind: 'studio',
	accepts: ['text/csv', 'application/json'],
	maxFiles: 1,
	produces: ['text/csv', 'application/json'],
	batch: 'none',
	env: 'main',
	ui: 'mask-data',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Data masking tool — hide columns in CSV or JSON',
		answer: 'Mask columns or nested values without uploading a dataset. Equal values get the same label within one copy, with new labels on the next export.',
		steps: ['Paste data or choose a UTF-8 CSV or JSON file.', 'Review fields and choose which to drop or replace.', 'Prepare, inspect and download the rechecked copy.'],
		limits: ['Masking does not guarantee anonymity. Unchanged values and patterns can still identify people.', 'CSV needs a header and comma separators. JSON paths apply across array items. Array elements are never removed.']
	}
});

export const backup = defineTool({
	id: 'security.backup',
	version: 1,
	title: 'Backup integrity checker',
	summary: 'Create a SHA-256 file list or compare a backup for changed, missing and extra files.',
	category: 'security',
	keywords: ['verify backup', 'checksum manifest', 'file integrity', 'compare files', 'SHA256', 'missing files', 'folder checksum'],
	icon: 'hard-drive',
	kind: 'studio',
	accepts: ['*/*'],
	maxFiles: 2000,
	folderInput: true,
	produces: ['application/json'],
	batch: 'none',
	env: 'main',
	ui: 'backup-integrity',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Verify a backup — find missing and changed files',
		answer: 'Record a local file set with streaming SHA-256 checksums, then check a second selection against the manifest. Only files you select are read.',
		steps: ['Choose the original files or one folder and create a manifest.', 'Download that manifest and keep it separately.', 'To compare, choose the backup files and the trusted manifest, then verify the results.'],
		limits: ['The manifest includes relative names, sizes and checksums. It is not signed and cannot establish who created the files.', 'Only files supplied by your browser are included, not empty folders, permissions or unavailable files. Names must be unambiguous.']
	}
});
