import { ToolRegistry, type ToolMeta } from '@tiffin/core';
import { CATEGORIES, starterRecipes, tools } from '@tiffin/tools';

export const registry = new ToolRegistry(tools);
export { CATEGORIES, starterRecipes };

export function slugify(s: string): string {
	return s
		.toLowerCase()
		.replace(/&/g, ' ')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/** SEO-friendly URL slug from the tool title: "Merge PDF" → "merge-pdf". */
export function toolSlug(tool: ToolMeta): string {
	return slugify(tool.title);
}

const bySlug = new Map(tools.map((t) => [toolSlug(t), t]));

export function toolBySlug(slug: string): ToolMeta | undefined {
	return bySlug.get(slug);
}

export function toolHref(tool: ToolMeta | string): string {
	const t = typeof tool === 'string' ? registry.get(tool) : tool;
	return t ? `/tools/${toolSlug(t)}` : '/tools';
}

/** Hand-picked order for the home bento (highest demand first). */
export const FEATURED = [
	'image.remove-bg',
	'pdf.compress',
	'pdf.merge',
	'image.compress',
	'image.convert',
	'pdf.from-images',
	'pdf.edit-sign',
	'media.transcribe',
	'image.resize',
	'pdf.ocr',
	'security.password',
	'utility.qr'
];
