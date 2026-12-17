import type { ToolMeta } from '@tiffin/core';
import * as pdf from './pdf/meta';
import * as office from './office/meta';
import * as image from './image/meta';
import * as media from './media/meta';
import * as text from './text/meta';
import * as data from './data/meta';
import * as dev from './dev/meta';
import * as security from './security/meta';
import * as archive from './archive/meta';
import * as utility from './utility/meta';
import * as calculators from './utility/calculators';
import * as business from './utility/business';
import * as ai from './ai/meta';

/** Every tool's lightweight metadata (no heavy code). */
export const tools: ToolMeta[] = [
	...Object.values(pdf),
	...Object.values(office),
	...Object.values(image),
	...Object.values(media),
	...Object.values(text),
	...Object.values(ai),
	...Object.values(data),
	...Object.values(dev),
	...Object.values(security),
	...Object.values(archive),
	...Object.values(utility),
	...Object.values(calculators),
	...Object.values(business)
];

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
