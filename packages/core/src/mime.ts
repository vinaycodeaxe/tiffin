import type { TFile } from './types';

/** Browser image types shared by the still-photo tools and their header checks. */
export const STILL_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Can a browser show it as it is? */
export function isPreviewableImage(type: string): boolean {
	return /^image\/(png|jpeg|webp|gif|avif|svg\+xml|bmp)$/.test(type);
}

/** Microsoft Office, OpenDocument and RTF documents by extension (canonical MIME types). */
export const OFFICE_TYPES = {
	doc: 'application/msword',
	dot: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	docm: 'application/vnd.ms-word.document.macroEnabled.12',
	dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
	dotm: 'application/vnd.ms-word.template.macroEnabled.12',
	odt: 'application/vnd.oasis.opendocument.text',
	ott: 'application/vnd.oasis.opendocument.text-template',
	rtf: 'application/rtf',
	xls: 'application/vnd.ms-excel',
	xlt: 'application/vnd.ms-excel',
	xla: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
	xlsb: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
	xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
	xltm: 'application/vnd.ms-excel.template.macroEnabled.12',
	xlam: 'application/vnd.ms-excel.addin.macroEnabled.12',
	ods: 'application/vnd.oasis.opendocument.spreadsheet',
	ots: 'application/vnd.oasis.opendocument.spreadsheet-template',
	ppt: 'application/vnd.ms-powerpoint',
	pps: 'application/vnd.ms-powerpoint',
	pot: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
	ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
	potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
	ppsm: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.12',
	potm: 'application/vnd.ms-powerpoint.template.macroEnabled.12',
	ppam: 'application/vnd.ms-powerpoint.addin.macroEnabled.12',
	odp: 'application/vnd.oasis.opendocument.presentation',
	otp: 'application/vnd.oasis.opendocument.presentation-template'
} as const;

/** Android apps: one file, or a ZIP with the files of one app. */
const APP_TYPE = 'application/vnd.android.package-archive';
const APP_EXTS = ['apk', 'xapk', 'apks', 'apkm'];

/** Extensions of Office files stored as an OLE compound file (legacy binary formats). */
const CFB_EXTS = new Set(['doc', 'dot', 'xls', 'xlt', 'xla', 'ppt', 'pps', 'pot']);

const EXT_TO_MIME: Record<string, string> = {
	...OFFICE_TYPES,
	...Object.fromEntries(APP_EXTS.map((ext) => [ext, APP_TYPE])),
	pdf: 'application/pdf',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	jfif: 'image/jpeg',
	webp: 'image/webp',
	avif: 'image/avif',
	gif: 'image/gif',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
	heic: 'image/heic',
	heif: 'image/heif',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	ico: 'image/x-icon',
	ttf: 'font/ttf',
	otf: 'font/otf',
	woff: 'font/woff',
	woff2: 'font/woff2',
	mp3: 'audio/mpeg',
	m4a: 'audio/mp4',
	aac: 'audio/aac',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	oga: 'audio/ogg',
	opus: 'audio/ogg',
	flac: 'audio/flac',
	mp4: 'video/mp4',
	m4v: 'video/mp4',
	mov: 'video/quicktime',
	webm: 'video/webm',
	mkv: 'video/x-matroska',
	json: 'application/json',
	har: 'application/har+json',
	csv: 'text/csv',
	tsv: 'text/tab-separated-values',
	txt: 'text/plain',
	md: 'text/markdown',
	srt: 'application/x-subrip',
	vtt: 'text/vtt',
	yaml: 'application/yaml',
	yml: 'application/yaml',
	xml: 'application/xml',
	html: 'text/html',
	zip: 'application/zip',
	rar: 'application/vnd.rar',
	'7z': 'application/x-7z-compressed',
	tar: 'application/x-tar',
	gz: 'application/gzip',
	tgz: 'application/gzip',
	bz2: 'application/x-bzip2',
	tbz2: 'application/x-bzip2',
	xz: 'application/x-xz',
	txz: 'application/x-xz',
	zst: 'application/zstd',
	iso: 'application/x-iso9660-image',
	cab: 'application/vnd.ms-cab-compressed',
	lzh: 'application/x-lzh-compressed',
	js: 'text/javascript',
	mjs: 'text/javascript',
	cjs: 'text/javascript',
	css: 'text/css',
	age: 'application/x-age-encrypted',
	pem: 'application/x-pem-file',
	crt: 'application/pkix-cert',
	cer: 'application/pkix-cert',
	der: 'application/pkix-cert',
	csr: 'application/pkcs10',
	p7b: 'application/x-pkcs7-certificates',
	p7c: 'application/x-pkcs7-certificates',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	m4r: 'audio/mp4',
	'3gp': 'video/3gpp',
	htm: 'text/html',
	markdown: 'text/markdown',
	log: 'text/plain',
	sha256: 'text/plain',
	sqlite: 'application/vnd.sqlite3',
	sqlite3: 'application/vnd.sqlite3',
	db: 'application/vnd.sqlite3',
	db3: 'application/vnd.sqlite3',
	parquet: 'application/vnd.apache.parquet',
	parq: 'application/vnd.apache.parquet',
	eml: 'message/rfc822',
	emlx: 'message/rfc822',
	msg: 'application/vnd.ms-outlook',
	vcf: 'text/vcard',
	vcard: 'text/vcard',
	ics: 'text/calendar',
	pcap: 'application/vnd.tcpdump.pcap',
	pcapng: 'application/vnd.tcpdump.pcap',
	cap: 'application/vnd.tcpdump.pcap',
	evtx: 'application/x-ms-evtx'
};

const MIME_TO_EXT: Record<string, string> = {
	'application/pdf': 'pdf',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/avif': 'avif',
	'image/gif': 'gif',
	'image/svg+xml': 'svg',
	'image/heic': 'heic',
	'image/heif': 'heif',
	'audio/mpeg': 'mp3',
	'audio/wav': 'wav',
	'video/mp4': 'mp4',
	'video/webm': 'webm',
	'application/json': 'json',
	'text/csv': 'csv',
	'text/plain': 'txt',
	'text/markdown': 'md',
	'application/x-subrip': 'srt',
	'text/vtt': 'vtt',
	'application/yaml': 'yaml',
	'application/zip': 'zip',
	[APP_TYPE]: 'apk',
	'application/vnd.rar': 'rar',
	'application/x-7z-compressed': '7z',
	'application/x-tar': 'tar',
	'application/gzip': 'gz',
	'application/x-bzip2': 'bz2',
	'application/x-xz': 'xz',
	'application/zstd': 'zst',
	'image/x-icon': 'ico',
	'font/ttf': 'ttf',
	'font/otf': 'otf',
	'font/woff': 'woff',
	'font/woff2': 'woff2',
	'text/css': 'css',
	'text/javascript': 'js',
	'application/x-age-encrypted': 'age',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'audio/mp4': 'm4a',
	'audio/ogg': 'ogg',
	'audio/flac': 'flac',
	'audio/aac': 'aac',
	'video/quicktime': 'mov',
	'video/x-matroska': 'mkv',
	'video/3gpp': '3gp',
	'text/html': 'html',
	'text/tab-separated-values': 'tsv',
	'application/msword': 'doc',
	'application/vnd.ms-excel': 'xls',
	'application/vnd.ms-powerpoint': 'ppt',
	'application/vnd.oasis.opendocument.text': 'odt',
	'application/vnd.oasis.opendocument.spreadsheet': 'ods',
	'application/vnd.oasis.opendocument.presentation': 'odp',
	'application/rtf': 'rtf',
	'application/vnd.sqlite3': 'sqlite',
	'application/vnd.apache.parquet': 'parquet',
	'application/vnd.tcpdump.pcap': 'pcap',
	'application/x-ms-evtx': 'evtx',
	'message/rfc822': 'eml',
	'application/vnd.ms-outlook': 'msg',
	'text/vcard': 'vcf',
	'text/calendar': 'ics'
};

export function extOf(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function baseName(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

export function mimeFromName(name: string): string {
	return EXT_TO_MIME[extOf(name)] ?? 'application/octet-stream';
}

export function extFromMime(mime: string): string {
	return MIME_TO_EXT[mime] ?? 'bin';
}

/** `image/*` matches `image/png`; `*\/*` matches anything. */
export function matchMime(mime: string, pattern: string): boolean {
	if (pattern === '*/*' || pattern === '*') return true;
	if (pattern.endsWith('/*')) return mime.startsWith(pattern.slice(0, -1));
	return mime === pattern;
}

export function accepts(patterns: string[], mime: string): boolean {
	return patterns.some((p) => matchMime(mime, p));
}

/** Do two pattern sets overlap (e.g. a step's outputs vs the next step's inputs)? */
export function overlaps(produced: string[], accepted: string[]): boolean {
	return produced.some((p) =>
		accepted.some((a) => matchMime(p, a) || matchMime(a, p) || p === '*/*' || a === '*/*')
	);
}

/** Replace the extension (and optionally add a suffix): `scan.heic` → `scan-small.jpg`. */
export function renameFile(name: string, opts: { ext?: string; suffix?: string } = {}): string {
	const base = baseName(name) || 'file';
	const ext = opts.ext ?? extOf(name);
	return `${base}${opts.suffix ? `-${opts.suffix}` : ''}${ext ? `.${ext}` : ''}`;
}

/** Make names unique within a list: `a.pdf`, `a (2).pdf`. The first file with a name keeps it. */
export function uniqueNames(files: TFile[]): TFile[] {
	const taken = new Set(files.map((f) => f.name.toLowerCase()));
	const seen = new Map<string, number>();
	return files.map((f) => {
		const key = f.name.toLowerCase();
		let n = seen.get(key) ?? 0;
		let name = f.name;
		if (n) {
			const ext = extOf(f.name);
			do name = `${baseName(f.name)} (${++n})${ext ? `.${ext}` : ''}`;
			while (taken.has(name.toLowerCase()));
			taken.add(name.toLowerCase());
		}
		seen.set(key, n || 1);
		return n ? { ...f, name } : f;
	});
}

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
	if (bytes.length < offset + sig.length) return false;
	return sig.every((b, i) => bytes[offset + i] === b);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
	let s = '';
	for (let i = start; i < Math.min(end, bytes.length); i++) s += String.fromCharCode(bytes[i]!);
	return s;
}

/**
 * Detect a file's real type from its first bytes (never trust extensions for security decisions).
 * Returns a MIME type, falling back to the extension, then `application/octet-stream`.
 */
export function sniffMime(head: Uint8Array, name = ''): string {
	const ext = extOf(name);
	if (startsWith(head, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
	if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
	if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
	if (ascii(head, 0, 4) === 'GIF8') return 'image/gif';
	if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return 'image/webp';
	if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return 'audio/wav';
	if (ascii(head, 4, 8) === 'ftyp') {
		const brand = ascii(head, 8, 12);
		if (['heic', 'heix', 'hevc', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'].includes(brand)) {
			return ext === 'avif' ? 'image/avif' : 'image/heic';
		}
		if (brand === 'avif' || brand === 'avis') return 'image/avif';
		if (brand === 'qt  ') return 'video/quicktime';
		if (brand.startsWith('M4A') || brand === 'M4B ') return 'audio/mp4';
		return 'video/mp4';
	}
	if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return ext === 'mkv' ? 'video/x-matroska' : 'video/webm';
	if (ascii(head, 0, 4) === 'OggS') return 'audio/ogg';
	if (ascii(head, 0, 4) === 'fLaC') return 'audio/flac';
	if (ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0)) {
		return 'audio/mpeg';
	}
	if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) {
		// OpenDocument files start with a stored "mimetype" entry naming their type.
		if (ascii(head, 30, 38) === 'mimetype') {
			const odf = ascii(head, 38, 38 + 80).match(/^application\/vnd\.oasis\.opendocument\.[a-z-]+/)?.[0];
			if (odf) return odf;
		}
		if ((ext in OFFICE_TYPES && !CFB_EXTS.has(ext)) || APP_EXTS.includes(ext)) return EXT_TO_MIME[ext]!;
		return 'application/zip';
	}
	// OLE compound files: legacy Office documents, Outlook messages, and password-protected OOXML files.
	if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
		return ext in OFFICE_TYPES || ext === 'msg' ? EXT_TO_MIME[ext]! : 'application/octet-stream';
	}
	if (ascii(head, 0, 16) === 'SQLite format 3\0') return 'application/vnd.sqlite3';
	// Its write-ahead log, which belongs with a database and opens where that does.
	if (startsWith(head, [0x37, 0x7f, 0x06, 0x82]) || startsWith(head, [0x37, 0x7f, 0x06, 0x83])) return 'application/vnd.sqlite3';
	// Network recordings in both byte orders, with microseconds or nanoseconds, and the newer kind.
	if ([[0xd4, 0xc3, 0xb2, 0xa1], [0xa1, 0xb2, 0xc3, 0xd4], [0x4d, 0x3c, 0xb2, 0xa1], [0xa1, 0xb2, 0x3c, 0x4d], [0x0a, 0x0d, 0x0d, 0x0a]].some((magic) => startsWith(head, magic))) return 'application/vnd.tcpdump.pcap';
	if (ascii(head, 0, 7) === 'ElfFile') return 'application/x-ms-evtx';
	if (ascii(head, 0, 4) === 'PAR1' || ascii(head, 0, 4) === 'PARE') return 'application/vnd.apache.parquet';
	if (ascii(head, 0, 5) === '{\\rtf') return 'application/rtf';
	if (ascii(head, 0, 21) === 'age-encryption.org/v1') return 'application/x-age-encrypted';
	if (ascii(head, 0, 4) === 'Rar!' && startsWith(head, [0x1a, 0x07], 4)) return 'application/vnd.rar';
	if (startsWith(head, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return 'application/x-7z-compressed';
	if (startsWith(head, [0x1f, 0x8b])) return 'application/gzip';
	if (ascii(head, 0, 3) === 'BZh' && /[1-9]/.test(ascii(head, 3, 4))) return 'application/x-bzip2';
	if (startsWith(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'application/x-xz';
	if (startsWith(head, [0x28, 0xb5, 0x2f, 0xfd])) return 'application/zstd';
	if (ascii(head, 257, 262) === 'ustar') return 'application/x-tar';
	if (ascii(head, 0, 4) === 'MSCF') return 'application/vnd.ms-cab-compressed';
	if (startsWith(head, [0x42, 0x4d])) return 'image/bmp';

	// Text-ish formats: decide by content, then extension.
	const text = ascii(head, 0, Math.min(head.length, 512)).replace(/^\uFEFF/, '').trimStart();
	if (/^<svg[\s>]/i.test(text) || (/^<\?xml/i.test(text) && /<svg[\s>]/i.test(text))) {
		return 'image/svg+xml';
	}
	if (ext && EXT_TO_MIME[ext]) return EXT_TO_MIME[ext]!;
	if (/^[[{]/.test(text)) return 'application/json';
	if (/^BEGIN:VCARD/i.test(text)) return 'text/vcard';
	if (/^BEGIN:VCALENDAR/i.test(text)) return 'text/calendar';
	if (looksLikeText(head)) return 'text/plain';
	return 'application/octet-stream';
}

function looksLikeText(head: Uint8Array): boolean {
	if (head.length === 0) return true;
	let control = 0;
	for (const b of head) {
		if (b === 0) return false;
		if (b < 9 || (b > 13 && b < 32)) control++;
	}
	return control / head.length < 0.02;
}

export async function sniffBlob(blob: Blob, name = ''): Promise<string> {
	const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
	return sniffMime(head, name);
}

export function kindOf(
	mime: string
): 'pdf' | 'image' | 'audio' | 'video' | 'data' | 'document' | 'text' | 'archive' | 'other' {
	if (mime === 'application/pdf') return 'pdf';
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('audio/')) return 'audio';
	if (mime.startsWith('video/')) return 'video';
	if (
		mime === 'text/csv' ||
		mime === 'application/json' ||
		mime === 'application/yaml' ||
		mime === 'text/tab-separated-values' ||
		mime.includes('spreadsheet') ||
		mime.startsWith('application/vnd.ms-excel')
	) {
		return 'data';
	}
	if (
		mime === 'application/rtf' ||
		mime === 'application/msword' ||
		mime.startsWith('application/vnd.ms-word') ||
		mime.startsWith('application/vnd.ms-powerpoint') ||
		mime.startsWith('application/vnd.openxmlformats-officedocument.') ||
		mime.startsWith('application/vnd.oasis.opendocument.')
	) {
		return 'document';
	}
	if (mime.startsWith('text/')) return 'text';
	if (/^application\/(zip|vnd\.android\.package-archive|x-age-encrypted|vnd\.rar|x-7z-compressed|x-tar|gzip|x-bzip2|x-xz|zstd|vnd\.ms-cab-compressed)$/.test(mime)) return 'archive';
	return 'other';
}
