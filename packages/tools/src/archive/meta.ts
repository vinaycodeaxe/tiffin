import { defineTool } from '../lib/util';

const SET_LIMIT = 5000;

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
	'application/zip',
	'application/vnd.android.package-archive'
];

export const zip = defineTool({
	id: 'archive.zip',
	version: 1,
	title: 'Create ZIP',
	summary: 'Bundle files into one .zip.',
	category: 'archive',
	keywords: ['zip', 'zip files together', 'compress folder', 'archive', 'bundle', 'package'],
	icon: 'folder-archive',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/zip'],
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memory: 150,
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
		title: 'Create a ZIP file — zip files together, no upload',
		answer: 'Zip files together in your browser — already-compressed photos and videos are stored as-is so it stays fast.',
		steps: ['Drop files.', 'Name the archive.', 'Press “{tool}”.']
	}
});

export const unzip = defineTool({
	id: 'archive.unzip',
	version: 3,
	title: 'Extract ZIP',
	summary: 'List ZIP contents and extract all or selected files, including from protected archives.',
	category: 'archive',
	keywords: ['unzip', 'extract', 'open zip', 'decompress', 'archive', 'password zip', 'encrypted zip', 'aes zip', 'unlock zip', 'list zip', 'browse zip', 'select files'],
	icon: 'folder-open',
	kind: 'transform',
	accepts: ['application/zip', 'application/vnd.android.package-archive'],
	produces: ['*/*'],
	batch: 'map',
	env: 'worker',
	ui: 'zip-contents',
	privateWorkspace: true,
	offlineReady: true,
	memoryFactor: 4,
	params: [
		{ id: 'password', label: 'Password (only if the ZIP has one)', type: 'password', default: '', secret: true, help: 'AES-256 and older ZipCrypto archives are supported. The password never leaves this device.' },
		{ id: 'skipHidden', label: 'Skip system files (__MACOSX, .DS_Store)', type: 'boolean', default: true },
		{ id: 'only', label: 'Current ZIP selection', type: 'text', default: '', hidden: true }
	],
	seo: {
		title: 'Unzip files online — also password-protected ZIPs',
		answer: 'Extract ZIP files without installing anything — including AES-256 password-protected ZIPs. Zip bombs and path tricks are blocked.',
		steps: ['Choose one ZIP to list its contents, or several ZIPs to extract all files.', 'Select paths and supply the known password if needed.', 'Press “{tool}”, then save the files one by one or together as a ZIP.'],
		limits: ['Up to 10,000 entries and 2 GiB expanded, with a limit on extreme compression. Unsafe names, ambiguous paths and links are rejected.', 'Listing does not check the file data. Only selected files are read and checked on extraction.'],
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
	memory: 150,
	params: [
		{ id: 'password', label: 'Password', type: 'password', default: '', secret: true, required: true, help: 'At least 8 characters. Share it separately from the ZIP.' },
		{ id: 'name', label: 'Archive name', type: 'text', default: 'protected.zip' },
		{
			id: 'encryption',
			label: 'Encryption',
			type: 'select',
			default: 'aes256',
			guard: ['aes256'],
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
		title: 'Password-protect a ZIP file — AES-256, no upload',
		answer: 'Put files in a ZIP locked with AES-256 encryption, right in your browser. Open it with 7-Zip, WinRAR, PeaZip, Keka or The Unarchiver — or with Tiffin’s Extract ZIP.',
		steps: ['Drop the files to protect.', 'Type a strong password (a few random words work well).', 'Press “{tool}” and send the ZIP; share the password another way.'],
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
	heavyFrom: 100,
	memoryFactor: 4,
	params: [
		{ id: 'password', label: 'Password (only if the archive has one)', type: 'password', default: '', secret: true, help: 'For password-protected ZIP files (AES or ZipCrypto). Encrypted RAR and 7z archives can’t be opened yet.' },
		{ id: 'skipHidden', label: 'Skip system files (__MACOSX, .DS_Store)', type: 'boolean', default: true },
		{ id: 'only', label: 'Selected files', type: 'text', default: '', advanced: true, help: 'Set by ticking files in the list. Empty extracts everything.' }
	],
	seo: {
		title: 'Extract RAR, 7z and TAR files — no upload',
		answer: 'Extract RAR (v4 and v5), 7z, TAR, TAR.GZ, GZ, BZ2, XZ, Zstandard, ISO and CAB archives in your browser — browse the contents, tick what you need and download it as files or one ZIP.',
		steps: ['Drop an archive.', 'Tick the files and folders you want (or leave everything selected).', 'Press “{tool}”, then save the files one by one or together as a ZIP.'],
		limits: ['Password-protected RAR and 7z archives can’t be opened yet — password-protected ZIPs can (Extract ZIP opens them too).', 'A single .bz2 or .xz file that isn’t a TAR archive isn’t supported yet (.gz is).', 'Very large archives (over about 1 GB) may not fit in a browser tab.'],
		faq: [{ q: 'Is it safe to open RAR files from the internet here?', a: 'The archive is read by a sandboxed WebAssembly engine inside your browser and nothing is executed. Paths that try to escape the folder are cleaned up, and the files never leave your device.' }]
	}
});

export const email = defineTool({
	id: 'archive.email',
	version: 1,
	title: 'Email file viewer',
	summary: 'Open .eml and Outlook .msg files with their attachments. No email app needed.',
	category: 'archive',
	keywords: ['email', 'open eml file', 'open msg file', 'eml viewer', 'msg viewer', 'outlook message', 'eml to pdf', 'msg to pdf', 'msg to eml', 'email attachments', 'extract attachments', 'saved email', 'emlx'],
	icon: 'mail-open',
	kind: 'studio',
	accepts: ['message/rfc822', 'application/vnd.ms-outlook'],
	produces: ['application/pdf', 'text/plain', 'message/rfc822', 'application/zip'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'email',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Open EML and MSG files: email file viewer',
		answer: 'Read an email saved as .eml or .msg on any computer or phone, without Outlook. Scripts and forms are removed and remote pictures stay blocked, so the sender can’t see that you opened it.',
		steps: [
			'Choose an .eml or .msg file.',
			'Read the message and its details. Check attachments that are marked before opening them.',
			'Save the attachments, or a copy of the message as PDF, text or .eml.'
		],
		limits: [
			'Up to 100 MB. The PDF and text copies have the details and the text, not the pictures, the sender’s layout or text the sender hid.',
			'Encrypted messages (S/MIME or PGP) need the email app that has the key. Signatures are pointed out but not checked.',
			'Attachments aren’t scanned for viruses. Nothing is saved or remembered until you choose to.'
		],
		faq: [
			{ q: 'Why are some pictures missing?', a: 'They’re stored on the sender’s server. Loading them would tell the sender when, and roughly where, you opened the email. Pictures inside the file are shown.' }
		]
	}
});

export const rename = defineTool({
	id: 'archive.rename',
	version: 1,
	title: 'Batch rename',
	summary: 'Preview new file names and download checked copies in a ZIP.',
	category: 'archive',
	keywords: ['rename files', 'bulk rename', 'file renamer', 'prefix', 'suffix', 'number files', 'find and replace'],
	icon: 'folder-pen',
	kind: 'studio',
	temporary: true,
	accepts: ['*/*'],
	produces: ['application/zip'],
	batch: 'none',
	minFiles: 1,
	maxFiles: 1000,
	folderInput: true,
	env: 'main',
	ui: 'batch-rename',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Batch rename files online — download copies in a ZIP',
		answer: 'Rename copies together without changing the originals. Tiffin reopens the ZIP and checks each name and every byte before download.',
		steps: ['Choose files or a folder.', 'Add a prefix, replace text or number the files. Review the old and new names.', 'Download the checked ZIP.'],
		limits: ['One flat ZIP, without folders. Matching names, including case and Unicode variants, get numbered suffixes.', 'Up to 1,000 files and 100 MB in total, less on some phones.']
	}
});

export const duplicates = defineTool({
	id: 'archive.duplicates',
	version: 1,
	title: 'Duplicate file finder',
	summary: 'Find byte-for-byte copies, even when names differ.',
	category: 'archive',
	keywords: ['duplicates', 'find duplicate files', 'identical', 'deduplicate', 'compare files', 'same contents', 'folder'],
	icon: 'copy',
	kind: 'studio',
	temporary: true,
	accepts: ['*/*'],
	produces: [],
	batch: 'none',
	minFiles: 2,
	maxFiles: SET_LIMIT,
	folderInput: true,
	env: 'main',
	ui: 'duplicate-finder',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Duplicate file finder — find identical files online',
		answer: 'Compare same-size files by streaming SHA-256 and checking matching bytes on this device, without deleting anything.',
		steps: ['Choose at least two files or add folders.', 'Select Find duplicates.', 'Review identical groups, empty files and same-size differences.'],
		limits: ['Up to 5,000 selected files. Selecting the same file twice counts it twice.']
	}
});

export const storage = defineTool({
	id: 'archive.storage',
	version: 1,
	title: 'Folder storage report',
	summary: 'See where space goes by folder and file type.',
	category: 'archive',
	keywords: ['folder size', 'disk usage', 'storage breakdown', 'directory size', 'space analyser', 'file sizes'],
	icon: 'hard-drive',
	kind: 'studio',
	temporary: true,
	accepts: ['*/*'],
	produces: [],
	batch: 'none',
	minFiles: 1,
	maxFiles: SET_LIMIT,
	folderInput: true,
	env: 'main',
	ui: 'folder-report',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Folder size checker — see which file types take up space',
		answer: 'Check the total size of selected files and compare extensions and relative folders, including their subfolders.',
		steps: ['Choose a folder here, or select multiple files.', 'Check for skipped entries and missing paths.', 'Sort by size or name. Change the display units if needed.'],
		limits: ['Up to 5,000 files. Browsers may omit inaccessible entries or folders with no files. This is not a scan of your drive.']
	}
});
