import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { unzipSync } from 'fflate';
import { crc32 } from 'hash-wasm';
import { parseXml } from '../lib/format';
import { xmlText } from '../lib/xml';
import { scanZip } from '../lib/zip';

export interface SpreadsheetReview {
	sheets: number;
	hiddenSheets: number;
	veryHidden: number;
	hiddenRows: number;
	hiddenColumns: number;
	filters: number;
	filtered: number;
	comments: number;
	threaded: number;
}

type Element = Extract<ReturnType<typeof parseXml>[number], { kind: 'el' }>;
const MiB = 1024 * 1024;
const incomplete = (reason: string): never => { throw new ToolError(phrase('Incomplete review. {reason}', { reason: phrase(reason) })); };
const broken = (): never => incomplete(uiLabel('A required XLSX part is missing, damaged or unsupported. Export a fresh .xlsx copy.'));

function elements(parent: Element, name: string) {
	return parent.children.filter((child): child is Element => child.kind === 'el' && child.name.split(':').at(-1) === name);
}

function one(parent: Element, name: string) {
	const matches = elements(parent, name);
	if (matches.length !== 1) return broken();
	return matches[0]!;
}

function attributes(element: Element) {
	const out = new Map<string, string>();
	const pattern = /([:\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*/y;
	while (pattern.lastIndex < element.attrs.length) {
		const pair = pattern.exec(element.attrs);
		if (!pair || out.has(pair[1]!)) return broken();
		out.set(pair[1]!, xmlText(pair[2] ?? pair[3]!));
	}
	return out;
}

function flag(value?: string) {
	if (value === undefined || value === '0' || value === 'false') return false;
	if (value === '1' || value === 'true') return true;
	return broken();
}

function countFilters(node: Element, result: SpreadsheetReview) {
	for (const range of elements(node, 'autoFilter')) {
		result.filters++;
		if (elements(range, 'filterColumn').some((col) => col.children.some((child) => child.kind === 'el')))
			result.filtered++;
	}
}

function countSheet(sheet: Element, result: SpreadsheetReview) {
	if (elements(sheet, 'sheetFormatPr').some((e) => flag(attributes(e).get('zeroHeight'))))
		incomplete(uiLabel('Rows are hidden by default in this workbook. Their visibility cannot be counted reliably.'));
	let previous = 0;
	for (const row of elements(one(sheet, 'sheetData'), 'row')) {
		const attrs = attributes(row);
		const index = Number(attrs.get('r') ?? previous + 1);
		if (!Number.isInteger(index) || index <= previous || index > 1_048_576) broken();
		previous = index;
		if (flag(attrs.get('hidden'))) result.hiddenRows++;
	}
	// An Excel col describes an inclusive span, not a single hidden column.
	const columns = new Uint8Array(16_384);
	for (const group of elements(sheet, 'cols')) {
		for (const col of elements(group, 'col')) {
			const attrs = attributes(col);
			const min = Number(attrs.get('min'));
			const max = Number(attrs.get('max'));
			if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > columns.length) broken();
			columns.fill(flag(attrs.get('hidden')) ? 1 : 0, min - 1, max);
		}
	}
	result.hiddenColumns += columns.reduce((sum, n) => sum + n, 0);
	countFilters(sheet, result);
}

/** Resolve OOXML relationships only against the in-memory part map. Never open external targets. */
function localPart(base: string, target: string) {
	const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
	if (!target || /[\\:?#]/.test(target)) return broken();
	for (const part of target.split('/')) {
		if (part === '..') {
			if (!parts.pop()) return broken();
		} else if (part && part !== '.') parts.push(part);
	}
	return parts.join('/');
}

function relationships(root: Element, base: string) {
	const links = new Map<string, { type: string; path: string }>();
	for (const item of elements(root, 'Relationship')) {
		const attrs = attributes(item);
		const type = attrs.get('Type')?.split('/').at(-1)?.toLowerCase();
		if (!type || !['worksheet', 'comments', 'threadedcomment', 'table'].includes(type)) continue;
		const id = attrs.get('Id');
		if (!id || links.has(id) || attrs.get('TargetMode') === 'External') return broken();
		links.set(id, { type, path: localPart(base, attrs.get('Target') ?? '') });
	}
	return links;
}

function relationshipId(element: Element) {
	return [...attributes(element)].find(([name]) => name.endsWith(':id'))?.[1] ?? '';
}

const relevant = (name: string) => name === '[Content_Types].xml' ||
	/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|(?:worksheets|tables|threadedComments|comments)\/.+\.xml(?:\.rels)?|comments\d*\.xml)$/i.test(name);

/** Only counts leave the worker; cell values, formulas, sheet names and comments do not. */
export async function reviewSpreadsheet(blob: Blob): Promise<SpreadsheetReview> {
	if (blob.size > 12 * MiB) incomplete(uiLabel('Choose an XLSX file up to 12 MiB.'));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const entries = scanZip(bytes);
	if (!entries || entries.some((e) => e.encrypted))
		return incomplete(uiLabel('Choose a readable XLSX file. Encrypted, old-format or damaged workbooks cannot be reviewed.'));
	const directory = new Map(entries.filter((e) => relevant(e.name)).map((e) => [e.name, e]));
	if (entries.length > 5000 || directory.size > 1000 || [...directory.values()].some((e) => e.size > 8 * MiB) ||
		[...directory.values()].reduce((sum, e) => sum + e.size, 0) > 24 * MiB)
		incomplete(uiLabel('The workbook has too many parts or expands beyond the review limit. Try a smaller copy.'));
	if (directory.size !== entries.filter((e) => relevant(e.name)).length) return broken();
	try {
		const files = unzipSync(bytes, { filter: (f) => directory.has(f.name) });
		const read = async (path: string, root: string) => {
			const data = files[path];
			const entry = directory.get(path);
			if (!entry || !data || entry.size !== data.length || parseInt(await crc32(data), 16) !== entry.crc32) return broken();
			const xml = new TextDecoder('utf-8', { fatal: true }).decode(data);
			if (/<!DOCTYPE|<!ENTITY|<(?:\w+:)?AlternateContent\b/i.test(xml)) return broken();
			let tags = 0;
			for (let i = 0; i < xml.length; i++)
				if (xml[i] === '<' && ++tags > 400_000) incomplete(uiLabel('A worksheet is too complex to review on this device.'));
			const roots = parseXml(xml).filter((n): n is Element => n.kind === 'el');
			if (roots.length !== 1 || roots[0]!.name.split(':').at(-1) !== root) return broken();
			return roots[0]!;
		};
		const types = elements(await read('[Content_Types].xml', 'Types'), 'Override').map(attributes);
		if (!types.some((t) => t.get('PartName') === '/xl/workbook.xml' && t.get('ContentType')?.endsWith('spreadsheetml.sheet.main+xml')))
			return incomplete(uiLabel('Only standard .xlsx workbooks are supported, not templates or macro-enabled files.'));
		const workbook = await read('xl/workbook.xml', 'workbook');
		const links = relationships(await read('xl/_rels/workbook.xml.rels', 'Relationships'), 'xl/workbook.xml');
		const sheets = elements(one(workbook, 'sheets'), 'sheet');
		if (!sheets.length || sheets.length > 200) return incomplete(uiLabel('Choose a workbook with 1 to 200 worksheets.'));
		const result: SpreadsheetReview = { sheets: sheets.length, hiddenSheets: 0, veryHidden: 0, hiddenRows: 0, hiddenColumns: 0, filters: 0, filtered: 0, comments: 0, threaded: 0 };
		const visited = new Set<string>();
		for (const item of sheets) {
			const state = attributes(item).get('state') ?? 'visible';
			if (!['visible', 'hidden', 'veryHidden'].includes(state)) return broken();
			if (state !== 'visible') result.hiddenSheets++;
			if (state === 'veryHidden') result.veryHidden++;
			const link = links.get(relationshipId(item));
			if (link?.type !== 'worksheet' || visited.has(link.path))
				return incomplete(uiLabel('A sheet is missing or not a standard worksheet. No complete count is available.'));
			visited.add(link.path);
			const sheet = await read(link.path, 'worksheet');
			countSheet(sheet, result);
			const rels = link.path.replace(/(^|\/)([^/]+)$/, '$1_rels/$2.rels');
			const parts = directory.has(rels) ? relationships(await read(rels, 'Relationships'), link.path) : new Map<string, { type: string; path: string }>();
			for (const group of elements(sheet, 'tableParts')) {
				for (const table of elements(group, 'tablePart'))
					if (parts.get(relationshipId(table))?.type !== 'table') return broken();
			}
			for (const { type, path } of parts.values()) {
				if (visited.has(path)) return broken();
				visited.add(path);
				if (type === 'table') countFilters(await read(path, 'table'), result);
				else if (type === 'comments') {
					const list = one(await read(path, 'comments'), 'commentList');
					result.comments += elements(list, 'comment').length;
				} else if (type === 'threadedcomment') {
					result.threaded += elements(await read(path, 'ThreadedComments'), 'ThreadedComment').length;
				} else return broken();
			}
		}
		// Reject orphaned or missing parts rather than quietly reporting zero for them.
		for (const type of types) {
			if (/(\.worksheet|\.table|\.comments|threadedcomments?)\+xml$/i.test(type.get('ContentType') ?? '') &&
				!visited.has(type.get('PartName')?.slice(1) ?? '')) return broken();
		}
		for (const name of directory.keys())
			if (name.startsWith('xl/') && name.endsWith('.xml') && name !== 'xl/workbook.xml' && !visited.has(name)) return broken();
		return result;
	} catch (error) {
		// Parser diagnostics can contain workbook text.
		if (error instanceof ToolError) throw error;
		return broken();
	}
}
