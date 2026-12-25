import { ToolError, uiLabel } from '@tiffin/core';
import Papa from 'papaparse';
import { safeCell } from '../lib/formula-guard';
import { jsonTree, type JsonNode } from '../lib/json-tree';
import { makeFile } from '../lib/util';

export type DataKind = 'csv' | 'json';
export type MaskAction = 'drop' | 'replace';
export interface MaskField {
	id: string;
	label: string;
	canDrop: boolean;
}

export const maskLimit = 512 * 1024;
const maxFields = 256;
const maxValues = 100_000;
const tooMany = () => new ToolError('Review at most 256 fields and 100,000 values at a time.');

function csvRows(text: string) {
	// Papa accepts stray quotes and mixed record endings as cell data. Don't guess where a private field ends.
	const field = /(?:"(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|[\r\n]|$)/y;
	let newline: '\n' | '\r\n' | '\r' | undefined;
	let fields = 0;
	while (field.lastIndex < text.length) {
		const match = field.exec(text);
		if (!match) throw new ToolError('Check the quoting in the CSV before masking it.');
		if (++fields > maxValues) throw tooMany();
		const separator = match[1];
		if (separator === '\n' || separator === '\r\n' || separator === '\r') {
			if (newline && separator !== newline) throw new ToolError('Use consistent line endings between CSV records.');
			newline = separator;
		}
	}
	const { data, errors, meta } = Papa.parse<string[]>(text, { delimiter: ',', newline, skipEmptyLines: false });
	if (errors.length) throw new ToolError('Check the quoting in the CSV before masking it.');
	if (text.endsWith(meta.linebreak)) data.pop();
	const width = data[0]?.length ?? 0;
	if (!width || data.length < 2) throw new ToolError('Include a header and at least one data row.');
	if (width > maxFields || width * data.length > maxValues) throw tooMany();
	if (data.some((row) => row.length !== width))
		throw new ToolError('Rows have different numbers of fields. Check the CSV before masking it.');
	return data;
}

function csvDocument(text: string) {
	const [header, ...rows] = csvRows(text);
	// Column identity is positional: repeated and empty headings must not collapse into one.
	const fields = header!.map((name, i) => ({ id: String(i), label: `Column ${i + 1}: ${name || uiLabel('(blank)')}`, canDrop: true }));
	return { kind: 'csv' as const, fields, count: rows.length, header: header!, rows };
}

function scalarKey(raw: string) {
	if (raw.startsWith('"')) return JSON.stringify(JSON.parse(raw));
	if (!/^-?\d/.test(raw)) return raw;
	// Equal decimals (1, 1.0, 10e-1) share a label without rounding long identifiers to a JS number.
	const [base, exponent = '0'] = raw.split(/[eE]/);
	const [whole, fraction = ''] = base!.replace(/^-/, '').split('.');
	const digits = (whole! + fraction).replace(/^0+/, '');
	if (!digits) return '0';
	let end = digits.length;
	while (digits[end - 1] === '0') end--;
	const power = Number(exponent) - fraction.length + digits.length - end;
	if (!Number.isSafeInteger(power)) throw new ToolError('A selected number has too large an exponent to mask reliably.');
	return `${raw.startsWith('-') ? '-' : ''}${digits.slice(0, end)}e${power}`;
}

function jsonDocument(text: string) {
	const fields = new Map<string, MaskField>();
	const containers = new Set<string>();
	const root = jsonTree(text, (path, property, container) => {
		if (container) containers.add(path);
		else fields.set(path, { id: path, label: path, canDrop: property });
		if (fields.size > maxFields) throw tooMany();
	});
	if (root.kind === 'scalar' || !fields.size) throw new ToolError('Choose a JSON object or array with values to mask.');
	if ([...fields.keys()].some((k) => containers.has(k)))
		throw new ToolError('A JSON path contains both containers and single values. Separate the records before masking.');
	return { kind: 'json' as const, fields: [...fields.values()], count: root.kind === 'array' ? root.items.length : 1, root };
}

export function maskDocument(text: string, kind: DataKind) {
	if (!text.trim()) throw new ToolError('Enter CSV or JSON first.');
	if (text.length > maskLimit || new Blob([text]).size > maskLimit) throw new ToolError('Review up to 512 KiB at a time.');
	if (/[\0\p{Cs}]/u.test(text)) throw new ToolError('Use valid Unicode text.');
	const source = text.replace(/^\uFEFF/, '');
	return kind === 'csv' ? csvDocument(source) : jsonDocument(source);
}

export async function maskData(doc: ReturnType<typeof maskDocument>, actions: ReadonlyMap<string, MaskAction>) {
	if (!actions.size) throw new ToolError('Choose a field to replace or drop.');
	for (const [id, action] of actions) {
		const field = doc.fields.find((f) => f.id === id);
		if (!field || (action === 'drop' && !field.canDrop)) throw new ToolError('Choose a listed field. Array entries cannot be dropped.');
	}
	const prefix = crypto.randomUUID().slice(0, 12);
	const labels = new Map<string, string>();
	const replace = (key: string) => {
		if (!labels.has(key)) labels.set(key, `MASK-${prefix}-${labels.size + 1}`);
		return labels.get(key)!;
	};
	let protectedCells = 0;
	let output: string;
	if (doc.kind === 'csv') {
		const keep = doc.fields.flatMap(({ id }, i) => actions.get(id) === 'drop' ? [] : [i]);
		if (!keep.length) throw new ToolError('Keep at least one column so the CSV still has rows.');
		const safe = (s: string) => {
			const cell = safeCell(s);
			if (cell !== s) protectedCells++;
			return cell;
		};
		const header = keep.map((i) => safe(doc.header[i]!));
		const rows = doc.rows.map((row) => keep.map((i) => actions.get(String(i)) === 'replace' ? replace(row[i]!) : safe(row[i]!)));
		output = Papa.unparse([header, ...rows], { quotes: true, newline: '\r\n' }) + '\r\n';
	} else {
		const write = (node: JsonNode): string => {
			if (node.kind === 'array') return '[' + node.items.map(write).join(',') + ']';
			if (node.kind === 'object') {
				const pairs = node.pairs.filter(([, child]) => child.kind !== 'scalar' || actions.get(child.field) !== 'drop');
				return '{' + pairs.map(([key, child]) => key + ':' + write(child)).join(',') + '}';
			}
			if (actions.get(node.field) !== 'replace') return node.raw;
			return JSON.stringify(replace(scalarKey(node.raw)));
		};
		output = write(doc.root) + '\n';
	}
	const file = makeFile(`masked.${doc.kind}`, doc.kind === 'csv' ? 'text/csv' : 'application/json', output);
	const copy = await file.blob.text();
	const result: unknown = doc.kind === 'json' ? JSON.parse(copy) : null;
	const rows = doc.kind === 'csv' ? csvRows(copy).length - 1 : Array.isArray(result) ? result.length : 1;
	if (copy !== output || rows !== doc.count) throw new ToolError('Could not verify the exported copy. Nothing was saved.');
	return { file, copy, rows, protectedCells };
}
