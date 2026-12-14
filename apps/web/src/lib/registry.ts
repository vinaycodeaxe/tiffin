import { ToolRegistry, type ToolMeta } from '@tiffin/core';
import { CATEGORIES, starterRecipes, tools } from '@tiffin/tools';
import { link } from '#lib/paths.js';

export const registry = new ToolRegistry(tools);
export { CATEGORIES, starterRecipes };

/** Real tools, not catalogue shortcuts (aliases) that open another tool. */
export const TOOL_COUNT = tools.filter((t) => !t.alias).length;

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

/** Site path of a tool's page, without the base path: '/tools/merge-pdf'. */
export function toolPath(tool: ToolMeta): `/tools/${string}` {
	return `/tools/${toolSlug(tool)}`;
}

/** Link to a tool's page (base-aware), or to the catalogue for an unknown id. */
export function toolHref(tool: ToolMeta | string): string {
	const t = typeof tool === 'string' ? registry.get(tool) : tool;
	return link(t ? toolPath(t) : '/tools');
}

/** Hand-picked order for the home bento (highest demand first). */
export const FEATURED = [
	'image.remove-bg',
	'pdf.compress',
	'pdf.merge',
	'pdf.to-word',
	'image.compress',
	'image.passport',
	'image.convert',
	'pdf.from-images',
	'pdf.edit-sign',
	'media.compress',
	'media.transcribe',
	'utility.qr'
];
