/** Barcodes: input validation and naming (pure, unit-tested) plus the self-hosted zxing-wasm writer. */
import { phrase, renderMessage, ToolError, type Phrase } from '@tiffin/core';

export type BarcodeFormat = 'Code128' | 'EAN13' | 'UPCA' | 'Code39' | 'ITF' | 'DataMatrix' | 'PDF417' | 'QRCode';

export const BARCODE_FORMATS: { value: BarcodeFormat; label: string; twoD: boolean }[] = [
	{ value: 'Code128', label: 'Code 128', twoD: false },
	{ value: 'EAN13', label: 'EAN-13', twoD: false },
	{ value: 'UPCA', label: 'UPC-A', twoD: false },
	{ value: 'Code39', label: 'Code 39', twoD: false },
	{ value: 'ITF', label: 'ITF', twoD: false },
	{ value: 'DataMatrix', label: 'Data Matrix', twoD: true },
	{ value: 'PDF417', label: 'PDF417', twoD: true },
	{ value: 'QRCode', label: 'QR code', twoD: true }
];

export function normalizeFormat(s: string): BarcodeFormat {
	return BARCODE_FORMATS.find((f) => f.value === s)?.value ?? 'Code128';
}

export const formatLabel = (f: BarcodeFormat) => BARCODE_FORMATS.find((x) => x.value === f)!.label;

/** Module size in pixels for a size preset (2-D codes need bigger modules to scan well). */
export function moduleScale(format: BarcodeFormat, size: string): number {
	const twoD = BARCODE_FORMATS.find((f) => f.value === format)!.twoD;
	const table = twoD ? { small: 4, medium: 8, large: 14 } : { small: 2, medium: 3, large: 5 };
	return table[size as keyof typeof table] ?? table.medium;
}

/** GS1 mod-10 check digit for EAN/UPC (digits without the check digit). */
export function eanCheckDigit(digits: string): number {
	let sum = 0;
	for (let i = 0; i < digits.length; i++) {
		const d = digits.charCodeAt(digits.length - 1 - i) - 48;
		sum += i % 2 === 0 ? d * 3 : d;
	}
	return (10 - (sum % 10)) % 10;
}

export interface PreparedCode {
	/** The line as typed. */
	input: string;
	/** What gets encoded (normalised, check digit added). */
	value: string;
	error?: string;
	detail?: Phrase;
	note?: string;
}

const MAX_BYTES: Partial<Record<BarcodeFormat, number>> = { QRCode: 2900, PDF417: 1800, DataMatrix: 1500 };

/** Validate and normalise one value for a format. */
export function prepareValue(line: string, format: BarcodeFormat): PreparedCode {
	const input = line;
	const raw = line.trim();
	const invalid = (value: string, detail: Phrase) => ({ input, value, error: renderMessage(detail), detail });
	if (!raw) return { input, value: '', error: 'Nothing to encode' };
	switch (format) {
		case 'EAN13':
		case 'UPCA': {
			const name = format === 'EAN13' ? 'EAN-13' : 'UPC-A';
			const len = format === 'EAN13' ? 13 : 12;
			const digits = raw.replace(/[\s-]/g, '');
			if (!/^\d+$/.test(digits)) return invalid(digits, phrase('{name} uses digits only', { name }));
			if (digits.length === len - 1) {
				const check = eanCheckDigit(digits);
				const detail = phrase('check digit {check} added', { check });
				return { input, value: `${digits}${check}`, note: renderMessage(detail), detail };
			}
			if (digits.length !== len) return invalid(digits, phrase('{name} needs {min} or {max} digits, not {count}', {
				name,
				min: len - 1,
				max: len,
				count: digits.length
			}));
			const check = eanCheckDigit(digits.slice(0, -1));
			if (digits.endsWith(String(check))) return { input, value: digits };
			return invalid(digits, phrase('Wrong check digit — the last digit should be {check}', { check }));
		}
		case 'Code39': {
			const upper = raw.toUpperCase();
			if (!/^[0-9A-Z .$/+%-]+$/.test(upper)) return { input, value: upper, error: 'Code 39 allows A–Z, 0–9, spaces and - . $ / + %' };
			return { input, value: upper, ...(upper !== raw ? { note: 'changed to capitals' } : {}) };
		}
		case 'ITF': {
			const digits = raw.replace(/\s/g, '');
			if (!/^\d+$/.test(digits)) return { input, value: digits, error: 'ITF uses digits only' };
			if (digits.length % 2) return { input, value: `0${digits}`, note: 'a leading 0 was added (ITF needs an even number of digits)' };
			return { input, value: digits };
		}
		case 'Code128': {
			if (!/^[\x20-\x7e]+$/.test(raw)) return { input, value: raw, error: 'Code 128 supports plain ASCII letters, digits and symbols' };
			if (raw.length > 80) return { input, value: raw, error: 'Too long for a Code 128 barcode (80 characters at most)' };
			return { input, value: raw };
		}
		default: {
			const max = MAX_BYTES[format] ?? 1500;
			if (new TextEncoder().encode(raw).length > max) return invalid(raw, phrase('Too long for one {format} (about {max} bytes at most)', {
				format: formatLabel(format),
				max
			}));
			return { input, value: raw };
		}
	}
}

/** First cell of a CSV/TSV row, honouring "quoted, cells". */
export function firstCell(row: string, delimiter = ','): string {
	if (!row.startsWith('"')) {
		const at = row.indexOf(delimiter);
		return at < 0 ? row : row.slice(0, at);
	}
	let out = '';
	for (let i = 1; i < row.length; i++) {
		const ch = row[i]!;
		if (ch === '"') {
			if (row[i + 1] === '"') {
				out += '"';
				i++;
			} else return out;
		} else out += ch;
	}
	return out;
}

/** The values to encode: one per line (first column for CSV), or the whole text as one code. */
export function barcodeInputs(text: string, opts: { perLine: boolean; delimiter?: string; header?: boolean }): string[] {
	const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
	if (!opts.perLine) return clean.trim() ? [clean.trim()] : [];
	let rows = clean.split('\n');
	if (opts.delimiter) rows = rows.map((r) => firstCell(r, opts.delimiter));
	const values = rows.map((r) => r.trim()).filter(Boolean);
	return opts.delimiter && opts.header ? values.slice(1) : values;
}

/** A filename from the encoded value: "8901234567890.png", or "barcode-003.png" for long or odd values. */
export function barcodeFileName(value: string, index: number, ext: string): string {
	const safe = value
		.replace(/[^\p{L}\p{N}._-]+/gu, '-')
		.replace(/^[-.]+|[-.]+$/g, '')
		.slice(0, 40);
	return `${safe && value.length <= 40 ? safe : `barcode-${String(index + 1).padStart(3, '0')}`}.${ext}`;
}

let prepared = false;

/** Draw one code with the self-hosted zxing-wasm writer (WASM fetched on first use, then cached). */
export async function writeCode(
	value: string,
	format: BarcodeFormat,
	opts: { scale: number; text: boolean; quietZone: boolean },
	assetUrl: (p: string) => string
): Promise<{ svg: string; png: Blob }> {
	const { writeBarcode, prepareZXingModule } = await import('zxing-wasm/writer');
	if (!prepared) {
		prepareZXingModule({
			overrides: {
				locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? assetUrl(`/vendor/zxing/${path}`) : prefix + path)
			}
		});
		prepared = true;
	}
	let out: Awaited<ReturnType<typeof writeBarcode>>;
	try {
		out = await writeBarcode(value, { format, scale: opts.scale, addHRT: opts.text, addQuietZones: opts.quietZone });
	} catch {
		throw new ToolError('The barcode engine couldn’t start.', 'If you’re offline, open this tool once while online so it’s saved for offline use.');
	}
	if (out.error || !out.image) throw new ToolError(
		phrase('Couldn’t make a {format} for “{value}”.', {
			format: phrase(formatLabel(format)),
			value: value.slice(0, 40)
		}),
		out.error || 'Try a shorter value.'
	);
	return { svg: out.svg, png: out.image };
}
