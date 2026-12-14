import { defineTool } from '../lib/util';

/** Formats the RAR/7z extractor understands (ZIP too, for picking single files). */
const ARCHIVE_TYPES = [
	'application/vnd.rar',
	'application/x-rar-compressed',
	'application/x-7z-compressed',
	'application/x-tar',
	'application/gzip',
	'application/x-gzip',
	'application/x-bzip2',
	'application/x-xz',
	'application/zstd',
	'application/x-iso9660-image',
	'application/vnd.ms-cab-compressed',
	'application/x-lzh-compressed',
	'application/x-cpio',
	'application/zip'
];

export const zip = defineTool({
	id: 'archive.zip',
	version: 1,
	title: 'Create ZIP',
	summary: 'Bundle files into one .zip.',
	category: 'archive',
	keywords: ['zip', 'compress folder', 'archive', 'bundle', 'package'],
	icon: 'folder-archive',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/zip'],
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 2,
	params: [
		{ id: 'name', label: 'Archive name', type: 'text', default: 'files.zip' },
		{
			id: 'level',
			label: 'Compression',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Smart (skip already-compressed files)' },
				{ value: 'store', label: 'None (fastest)' },
				{ value: 'max', label: 'Maximum' }
			],
			advanced: true
		}
	],
	seo: {
		answer: 'Zip files together in your browser — already-compressed photos and videos are stored as-is so it stays fast.',
		steps: ['Drop files.', 'Name the archive.', 'Press Run.']
	}
});

export const unzip = defineTool({
	id: 'archive.unzip',
	version: 2,
	title: 'Extract ZIP',
	summary: 'Open .zip archives — including password-protected ones.',
	category: 'archive',
	keywords: ['unzip', 'extract', 'open zip', 'decompress', 'archive', 'password zip', 'encrypted zip', 'aes zip', 'unlock zip'],
	icon: 'folder-open',
	kind: 'transform',
	accepts: ['application/zip'],
	produces: ['*/*'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 4,
	params: [
		{ id: 'password', label: 'Password (only if the ZIP has one)', type: 'password', default: '', secret: true, help: 'AES-256 and older ZipCrypto archives are supported. It never leaves this device.' },
		{ id: 'skipHidden', label: 'Skip system files (__MACOSX, .DS_Store)', type: 'boolean', default: true }
	],
	seo: {
		answer: 'Extract ZIP files without installing anything — including AES-256 password-protected ZIPs. Zip bombs and path tricks are blocked.',
		steps: ['Drop a .zip.', 'If it is password-protected, type the password.', 'Press Run and save the files you need.'],
		faq: [{ q: 'Can it open password-protected ZIPs?', a: 'Yes — both AES-256 ZIPs (made by 7-Zip, WinRAR, WinZip or Tiffin) and older ZipCrypto ones, as long as you know the password.' }]
	}
});

export const zipEncrypt = defineTool({
	id: 'archive.zip-encrypt',
	version: 1,
	title: 'Password-protect ZIP',
	summary: 'Zip files with an AES-256 password — opens in 7-Zip, WinRAR and Keka.',
	category: 'archive',
	keywords: ['password protect zip', 'encrypt zip', 'zip with password', 'aes zip', 'secure zip', 'lock files', 'protected archive', '7-zip'],
	icon: 'folder-lock',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/zip'],
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 3,
	params: [
		{ id: 'password', label: 'Password', type: 'password', default: '', secret: true, required: true, help: 'At least 8 characters. Share it separately from the ZIP.' },
		{ id: 'name', label: 'Archive name', type: 'text', default: 'protected.zip' },
		{
			id: 'encryption',
			label: 'Encryption',
			type: 'select',
			default: 'aes256',
			options: [
				{ value: 'aes256', label: 'AES-256 (recommended)' },
				{ value: 'zipcrypto', label: 'ZipCrypto (weak, legacy)' }
			],
			help: 'ZipCrypto can be cracked in minutes. Use it only if the receiver must open the ZIP with Windows Explorer or macOS Archive Utility.'
		},
		{
			id: 'level',
			label: 'Compression',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Smart (skip already-compressed files)' },
				{ value: 'store', label: 'None (fastest)' },
				{ value: 'max', label: 'Maximum' }
			],
			advanced: true
		}
	],
	seo: {
		answer: 'Put files in a ZIP locked with AES-256 encryption, right in your browser. Open it with 7-Zip, WinRAR, PeaZip, Keka or The Unarchiver — or with Tiffin’s Extract ZIP.',
		steps: ['Drop the files to protect.', 'Type a strong password (a few random words work well).', 'Press Run and send the ZIP; share the password another way.'],
		limits: [
			'Windows File Explorer and macOS Finder/Archive Utility can’t open AES-encrypted ZIPs — the receiver needs 7-Zip, WinRAR, Keka, The Unarchiver or a similar app.',
			'File names inside a ZIP are not encrypted, only the contents.'
		],
		faq: [
			{ q: 'Why won’t Windows open my protected ZIP?', a: 'Windows’ built-in ZIP support only understands the old ZipCrypto scheme, which is easy to crack. Install 7-Zip (free) to open AES ZIPs — or, if you must, choose ZipCrypto under Encryption.' },
			{ q: 'How do I open it again?', a: 'Use Tiffin’s Extract ZIP and type the password, or any app that supports AES ZIPs.' }
		]
	}
});

export const extract = defineTool({
	id: 'archive.extract',
	version: 1,
	title: 'Extract RAR, 7z & TAR',
	summary: 'Open RAR, 7z, TAR, GZ, BZ2, XZ and ZST archives and pick the files you need.',
	category: 'archive',
	keywords: ['rar', 'unrar', '7z', '7zip', 'tar', 'tar.gz', 'tgz', 'gz', 'gzip', 'bz2', 'xz', 'zst', 'zstd', 'iso', 'extract', 'open rar', 'decompress', 'unarchive'],
	icon: 'package-open',
	kind: 'transform',
	accepts: ARCHIVE_TYPES,
	produces: ['*/*'],
	batch: 'map',
	// libarchive runs in its own worker (lib/archive.ts), started from the page.
	env: 'main',
	ui: 'archive-tree',
	heavy: true,
	memoryFactor: 4,
	params: [
		{ id: 'password', label: 'Password (only if the archive has one)', type: 'password', default: '', secret: true, help: 'For password-protected ZIP files (AES or ZipCrypto). Encrypted RAR and 7z archives can’t be opened yet.' },
		{ id: 'skipHidden', label: 'Skip system files (__MACOSX, .DS_Store)', type: 'boolean', default: true },
		{ id: 'only', label: 'Selected files', type: 'text', default: '', advanced: true, help: 'Set by ticking files in the list. Empty extracts everything.' }
	],
	seo: {
		answer: 'Extract RAR (v4 and v5), 7z, TAR, TAR.GZ, GZ, BZ2, XZ, Zstandard, ISO and CAB archives in your browser — browse the contents, tick what you need and download it as files or one ZIP.',
		steps: ['Drop an archive.', 'Tick the files and folders you want (or leave everything selected).', 'Press Run, then save files one by one or all as a ZIP.'],
		limits: ['Password-protected RAR and 7z archives can’t be opened yet — password-protected ZIPs can (Extract ZIP opens them too).', 'A single .bz2 or .xz file that isn’t a TAR archive isn’t supported yet (.gz is).', 'Very large archives (over about 1 GB) may not fit in a browser tab.'],
		faq: [{ q: 'Is it safe to open RAR files from the internet here?', a: 'The archive is read by a sandboxed WebAssembly engine inside your browser and nothing is executed. Paths that try to escape the folder are cleaned up, and the files never leave your device.' }]
	}
});
