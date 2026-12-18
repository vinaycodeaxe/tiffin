import {
	accepts,
	parameterLabels,
	mimeFromName,
	secretFields,
	ToolRegistry,
	validateRecipe,
	type Recipe,
	type TFile,
	type ToolMeta
} from '@tiffin/core';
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

/** The first four are the primary home shortcuts. Prefer everyday jobs to model downloads. */
export const FEATURED = [
	'image.compress',
	'pdf.merge',
	'pdf.compress',
	'pdf.to-word',
	'image.convert',
	'pdf.from-images',
	'pdf.edit-sign',
	'media.compress',
	'image.remove-bg',
	'image.passport',
	'media.transcribe',
	'utility.qr'
];

/** A category query gets the whole category, popular tools first. Only fuzzy matches are capped. */
export function searchTools(
	query: string,
	limit: number,
	translate?: (source: string) => string
): ToolMeta[] {
	const term = query.trim().toLowerCase().replace(/\s+/g, ' ');
	// Rank exact size examples first, then tools that take a KB target of any size.
	const compact = term.replace(/(\d)\s+kb\b/g, '$1kb').replace(/\bto\s+(?=\d+kb\b)/g, '');
	const general = compact.replace(/\b(?:\d+\s*[-–]\s*)?\d+kb\b/g, 'kb');
	const pair = /^([a-z0-9]+) to ([a-z0-9]+)$/.exec(compact);
	const hits = registry.search(compact, pair ? tools.length : limit, translate);
	if (pair) {
		// Prefer a named direction, then a dedicated converter. An editor may list both
		// MIME types but only return a file in its original format.
		const from = mimeFromName(`file.${pair[1]}`);
		const to = mimeFromName(`file.${pair[2]}`);
		const named = hits.filter(
			(t) =>
				t.title.toLowerCase() === compact || t.keywords.some((k) => k.toLowerCase() === compact)
		);
		const converters = tools.filter(
			(t) => t.id.endsWith('.convert') && t.accepts.includes(from) && t.produces.includes(to)
		);
		return [...new Set([...named, ...converters, ...hits])].slice(0, limit);
	}
	if (general !== compact)
		return [...new Set([...hits, ...registry.search(general, limit, translate)])].slice(0, limit);
	const category = CATEGORIES.find(
		(c) =>
			c.id === term || c.title.toLowerCase() === term || translate?.(c.title).toLowerCase() === term
	);
	if (!category) return hits;
	const group = registry.byCategory(category.id);
	const featured = FEATURED.map((id) => registry.get(id)).filter(
		(t): t is ToolMeta => t?.category === category.id
	);
	return [...new Set([...featured, ...group, ...hits])].slice(0, Math.max(limit, group.length));
}

/** Put the lightweight form-photo workflow first without changing the Recipes catalogue. */
export const homeRecipes = [...starterRecipes].sort(
	(a, b) => Number(b.id === 'form-upload-photo') - Number(a.id === 'form-upload-photo')
);

/** A handoff must use the entire selection, whether it's a single tool or a recipe's first step. */
export function compatibleTools(files: Pick<TFile, 'type'>[]) {
	const types = [...new Set(files.map((f) => f.type))];
	return registry.all().filter((t) => {
		if (files.length < (t.minFiles ?? 1) || files.length > (t.maxFiles ?? Infinity)) return false;
		if (!types.every((type) => accepts(t.accepts, type))) return false;
		if (t.id === 'utility.application') {
			const pdfs = files.filter((file) => file.type === 'application/pdf').length;
			return pdfs <= 1 && files.length - pdfs <= 2;
		}
		// A video and its captions, not two videos or two caption files.
		if (t.id === 'media.subtitles')
			return (
				types.some((m) => m.startsWith('video/')) && types.some((m) => !m.startsWith('video/'))
			);
		return true;
	});
}

const filePriority = [
	...FEATURED.slice(0, 6),
	'pdf.resume',
	'utility.application',
	...FEATURED.slice(6)
];

export function fileSuggestions(files: Pick<TFile, 'type'>[], flattenedFolder = false) {
	// Home drops can omit hidden or unreadable directory entries and lose subfolder names.
	const repick = flattenedFolder ? registry.all().filter((t) => t.folderInput) : [];
	const tools = compatibleTools(files).filter(
		(t) => !flattenedFolder || (!t.folderInput && !(t.temporary && (t.minFiles ?? 1) > 1))
	);
	const rank = (t: ToolMeta) => {
		if (t.id === 'pdf.compress' && files.length === 1) return -1;
		const i = filePriority.indexOf(t.id);
		if (i !== -1) return i;
		// An any-file studio isn't a more specific match just because it needs two files.
		if (t.temporary && t.accepts.includes('*/*')) return 300;
		if ((t.minFiles ?? 1) > 1) return filePriority.length;
		return t.accepts.includes('*/*') ? 200 : 100;
	};
	const recipes = homeRecipes.filter((r) => {
		// Transcribe accepts audio too, but this recipe burns captions into the original videos.
		if (r.id === 'auto-caption-video' && !files.every((f) => f.type.startsWith('video/')))
			return false;
		return tools.some((t) => t.id === r.steps[0]?.tool);
	});
	return { tools: tools.sort((a, b) => rank(a) - rank(b)), recipes, repick };
}

/** Executable handoffs, unlike related links, must use every selected output. */
export function resultSuggestions(files: Pick<TFile, 'type'>[], tool?: ToolMeta): ToolMeta[] {
	const compatible = fileSuggestions(files).tools.filter((t) => t.id !== tool?.id);
	const checks =
		tool?.id === 'office.word-to-pdf' || tool?.id === 'pdf.ocr'
			? ['pdf.resume', 'utility.application']
			: ['utility.application', 'pdf.resume'];
	const first = [...(tool?.next ?? []), ...checks].flatMap((id) => {
		// The signing studio can take one extracted PNG as ink, not a JPEG or a batch.
		if (
			id === 'pdf.edit-sign' &&
			tool?.id === 'image.signature' &&
			files.length === 1 &&
			files[0]?.type === 'image/png'
		)
			return [registry.require(id)];
		return compatible.filter((t) => t.id === id);
	});
	return [...new Set([...first, ...compatible.filter((t) => t.kind === 'transform')])].slice(0, 6);
}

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

/** Only what the runner shows before a run. Starter pages get this at build time, not every tool's options and SEO. */
export function recipeInfo(recipe: Recipe) {
	const first = registry.get(recipe.steps[0]?.tool ?? '');
	return {
		first: first ? { title: first.title, accepts: first.accepts, batch: first.batch } : null,
		steps: recipe.steps.map((s) => {
			const tool = registry.get(s.tool);
			return {
				title: tool?.title ?? s.tool,
				icon: tool?.icon ?? 'file',
				href: tool ? toolHref(tool) : null,
				options: parameterLabels(s.tool, s.params, registry)
			};
		}),
		errors: validateRecipe(recipe, registry).filter((issue) => issue.level === 'error'),
		asks: secretFields(recipe, registry),
		packs: [...new Set(recipe.steps.flatMap((s) => registry.get(s.tool)?.packs ?? []))]
	};
}
export type RecipeInfo = ReturnType<typeof recipeInfo>;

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
