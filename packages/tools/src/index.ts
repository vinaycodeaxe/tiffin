import type { ToolDefinition, ToolMeta } from '@tiffin/core';
import * as pdf from './pdf/meta';
import * as office from './office/meta';
import * as documents from './office/documents';
import * as image from './image/meta';
import * as media from './media/meta';
import * as text from './text/meta';
import * as data from './data/meta';
import * as dev from './dev/meta';
import * as security from './security/meta';
import * as insideFiles from './security/files';
import * as network from './security/network';
import * as received from './security/received';
import * as website from './security/website';
import * as everydaySecurity from './security/everyday';
import * as archive from './archive/meta';
import * as utility from './utility/meta';
import * as calculators from './utility/calculators';
import * as business from './utility/business';
import * as classroom from './utility/classroom';
import * as ai from './ai/meta';
import * as learning from './security/learning';

// Preserve native module namespace order even in Vite's build-time evaluator, which enumerates
// exports in declaration order. This order also breaks ties in search and related-tool suggestions.
const groups: Record<string, ToolDefinition>[] = [
	pdf, office, documents, image, media, text, ai, data, dev, security, everydaySecurity, website, received, network, insideFiles, archive, utility, calculators, business, classroom, learning
];
export const tools = groups.flatMap((group) => Object.keys(group).sort().map((key) => group[key]!));

/** Keep the complete runnable schema, but send the guide only on its own prerendered page. */
export function catalogueTools(definitions: ToolDefinition[]): ToolMeta[] {
	return definitions.map(({ seo: _guide, ...tool }) => tool);
}

export const CATEGORIES: { id: ToolMeta['category']; title: string; blurb: string }[] = [
	{ id: 'pdf', title: 'PDF', blurb: 'Merge, compress, sign, print, redact and OCR' },
	{ id: 'office', title: 'Office', blurb: 'Word, Excel and PowerPoint to PDF and back' },
	{ id: 'image', title: 'Images', blurb: 'Create, frame, compress, crop and convert' },
	{ id: 'media', title: 'Video & audio', blurb: 'Compress, convert, trim and record' },
	{ id: 'ai', title: 'On-device AI', blurb: 'Cut-outs, upscaling, speech, translation and summaries' },
	{ id: 'text', title: 'Text', blurb: 'Count words, change case, clean and sort' },
	{ id: 'data', title: 'Data', blurb: 'CSV, JSON, Excel and SQL' },
	{ id: 'dev', title: 'Developer', blurb: 'Formatters, converters, regex and diff' },
	{ id: 'security', title: 'Security', blurb: 'Privacy checks, redaction, encryption, passwords and file integrity' },
	{ id: 'archive', title: 'Files', blurb: 'Rename, duplicates, storage, ZIP, RAR and 7z' },
	{ id: 'utility', title: 'Utilities', blurb: 'QR codes, barcodes, invoices and more' },
	{ id: 'calculator', title: 'Calculators', blurb: 'EMI, GST, SIP, age, percentages and units' }
];

export { recipes as starterRecipes } from './recipes';
