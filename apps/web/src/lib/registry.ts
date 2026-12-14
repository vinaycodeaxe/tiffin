import { ToolRegistry, type Recipe, type ToolMeta } from '@tiffin/core';
import { CATEGORIES, starterRecipes, tools } from '@tiffin/tools';
import { link } from '#lib/paths.js';

/*
 * The whole tool catalogue: every tool's metadata, search and the starter recipes. Pages get what they
 * show from their load functions at build time (see ToolCard), and browser code that needs the rest
 * loads this module on demand through catalogue() in #lib/catalogue.js — never in a page's first load.
 */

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

/** What a tile or link needs to show a tool, without the tool's full metadata. */
export interface ToolCard {
	id: string;
	title: string;
	summary: string;
	icon: string;
	href: string;
	/** Runs an AI model on the device. */
	ai: boolean;
	offlineReady?: boolean;
}

export function toolCard(t: ToolMeta): ToolCard {
	return {
		id: t.id,
		title: t.title,
		summary: t.summary,
		icon: t.icon,
		href: toolHref(t),
		ai: t.category === 'ai' || !!t.packs?.length,
		...(t.offlineReady ? { offlineReady: true } : {})
	};
}

/** A recipe step as a recipe card shows it. */
export interface StepInfo {
	title: string;
	icon: string;
}

export function recipeSteps(recipe: Pick<Recipe, 'steps'>): StepInfo[] {
	return recipe.steps
		.map((s) => registry.get(s.tool))
		.filter((t) => !!t)
		.map((t) => ({ title: t.title, icon: t.icon }));
}

/** A starter recipe as its card shows it. */
export interface RecipeCardInfo {
	id: string;
	name: string;
	emoji?: string;
	description?: string;
	audience: string;
	steps: StepInfo[];
}

export function recipeCard(r: (typeof starterRecipes)[number]): RecipeCardInfo {
	return {
		id: r.id,
		name: r.name,
		...(r.emoji ? { emoji: r.emoji } : {}),
		...(r.description ? { description: r.description } : {}),
		audience: r.audience,
		steps: recipeSteps(r)
	};
}
