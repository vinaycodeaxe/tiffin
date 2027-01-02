import {
	accepts,
	combines,
	kindOf,
	overlaps,
	parameterLabels,
	resolveParams,
	secretFields,
	ToolRegistry,
	validateRecipe,
	type Params,
	type ParamSpec,
	type Recipe,
	type TFile,
	type ToolMeta
} from '@tiffin/core';
import { CATEGORIES, packDownloads, starterRecipes, tools } from '@tiffin/tools/catalogue';
import { taskPath } from '#lib/i18n/tool-pages.js';
import { link } from '#lib/paths.js';
import { popularTools, toolGroups } from './categories';
import { ENGINE_BYTES } from './engine-bytes';
import { recipeFilters, starterTask } from './recipes/tasks';
import {
	formatType,
	normalized,
	personalCard,
	rankRecipes,
	taskQuery,
	vague,
	words,
	type Lookup,
	type SearchRecipe,
	type TaskQuery
} from './search';
import { slugify } from './slug';
import type { SavedRecipe } from './stores/recipes.svelte';

/*
 * The whole tool catalogue: every tool's metadata, search and the starter recipes. Pages get what they
 * show from their load functions at build time (see ToolCard), and browser code that needs the rest
 * loads this module on demand through catalogue() in #lib/catalogue.js — never in a page's first load.
 */

export const registry = new ToolRegistry(tools);
export { CATEGORIES, slugify, starterRecipes };

/** Real tools, not catalogue shortcuts (aliases) that open another tool. */
export const TOOL_COUNT = tools.filter((t) => !t.alias).length;

/** SEO-friendly URL slug from the tool title: "Merge PDF" → "merge-pdf". */
export function toolSlug(tool: ToolMeta): string {
	return slugify(tool.title);
}

export function toolBySlug(slug: string): ToolMeta | undefined {
	return tools.find((tool) => toolSlug(tool) === slug);
}

/** Site path of a tool's page, without the base path: '/tools/merge-pdf'. */
export function toolPath(tool: ToolMeta): `/tools/${string}` {
	return `/tools/${toolSlug(tool)}`;
}

/** Link to a tool's page (base-aware), or to the catalogue for an unknown id. */
export function toolHref(tool: ToolMeta | string, locale?: string): string {
	const t = typeof tool === 'string' ? registry.get(tool) : tool;
	return link(t ? taskPath(toolSlug(t), locale) : '/tools');
}

/** Site path of a category's page, named like a tool's: 'Video & audio' → '/tools/video-audio'. */
export function categoryPath(id: ToolMeta['category']): `/tools/${string}` {
	const category = CATEGORIES.find((c) => c.id === id);
	if (!category) throw new Error(`Unknown category: ${id}`);
	return `/tools/${slugify(category.title)}`;
}

/** Everything in a category: what most people come for, then the rest from A to Z. */
export function categoryTools(id: ToolMeta['category']): ToolMeta[] {
	const popular = popularTools[id].map((tool) => registry.require(tool));
	const rest = registry.byCategory(id).filter((t) => !popular.includes(t));
	return [...popular, ...rest.sort((a, b) => a.title.localeCompare(b.title, 'en'))];
}

/** The same in groups, for a large category. What is in none of them comes last. */
export function categoryGroups(id: ToolMeta['category']) {
	const groups = (toolGroups[id] ?? []).map(({ tools, ...group }) => ({
		...group,
		tools: tools.map((tool) => registry.require(tool))
	}));
	if (!groups.length) return [];
	const there = new Set(groups.flatMap(({ tools }) => tools));
	const tools = categoryTools(id).filter((tool) => !there.has(tool));
	return [...groups, { id: 'more', title: 'More', tools }].filter(({ tools }) => tools.length);
}

/** Home's popular tools, in order; also the first results and file suggestions. Add a tool by its ID. */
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

// Use the same task labels for public links and search, including after a language change.
const tasks = [
	{ id: 'brand-kit', icon: 'palette' },
	{ id: 'utility.application', icon: 'badge-check', title: 'Check application files' },
	{ id: 'scan-to-searchable-pdf', icon: 'book-open', title: 'Searchable study notes' },
	{ id: 'product-photo-pack', icon: 'images' },
	{ id: 'csv-to-api-json', icon: 'braces' },
	{ id: 'media.redact', icon: 'eye-off', title: 'Redact a recording' }
];

export function taskLinks() {
	return tasks.map(({ id, title, icon }) => {
		const tool = registry.get(id);
		if (tool) return { id, title: title ?? tool.title, icon, href: toolHref(tool) };
		const recipe = starterRecipes.find((r) => r.id === id);
		if (!recipe) throw new Error(`Unknown featured task: ${id}`);
		return { id, title: title ?? recipe.name, icon, href: link(`/recipes/${id}`) };
	});
}

interface Matches {
	hits: ToolMeta[];
	strength: 'exact' | 'match' | 'partial';
}

/** `loose`: when nothing fits every word, look again without some of them. */
function toolMatches(q: TaskQuery, limit: number, translate?: Lookup, loose = true): Matches {
	const search = (s: string) => registry.search(s, tools.length, translate);
	const result = (hits: ToolMeta[], strength: Matches['strength'] = 'match', count = limit) => ({
		hits: [...new Set(hits)].slice(0, count),
		strength
	});
	if (!q.text) return result([...FEATURED.map((id) => registry.require(id)), ...tools]);
	// A category query gets the whole category, popular tools first.
	const category = CATEGORIES.find(
		(c) =>
			c.id === q.text ||
			normalized(c.title) === q.text ||
			(translate && normalized(translate(c.title)) === q.text)
	);
	const direct = search(q.term);
	if (category) {
		const group = categoryTools(category.id);
		const featured = FEATURED.map((id) => registry.get(id)).filter(
			(t): t is ToolMeta => t?.category === category.id
		);
		return result([...featured, ...group, ...direct], 'exact', Math.max(limit, group.length));
	}
	const named = (tool: ToolMeta, term: string) =>
		normalized(tool.title) === term ||
		(translate && normalized(translate(tool.title)) === term) ||
		tool.keywords.some((k) => normalized(k) === term);
	const exact = direct.filter((t) => named(t, q.term));
	// Said with a few words more, such as “free”, it's still the same task. A workflow isn't.
	// A single word that's left is too little to go by: “word file” isn't about counting words.
	const phrase = q.pair || q.workflow ? '' : q.terms.join(' ');
	if (!exact.length && q.terms.length > 1 && phrase !== q.term)
		exact.push(...search(phrase).filter((t) => named(t, phrase)));
	// Of several tools that say they do a task, the ones most people use come first.
	if (q.terms.length > 1)
		exact.sort((a, b) => Number(FEATURED.includes(b.id)) - Number(FEATURED.includes(a.id)));
	const shortcut = tasks.find(
		({ title }) =>
			title &&
			(normalized(title) === q.text || (translate && normalized(translate(title)) === q.text))
	);
	const destination = shortcut && registry.get(shortcut.id);
	if (destination) exact.unshift(destination);
	const strength = exact.length ? 'exact' : 'match';
	if (q.pair) {
		// Never relax a format or reverse a conversion. Editors that list both MIME types
		// may only return the original format, so use named directions and converters.
		const { from, to } = q.pair;
		const direction = `${from.word} to ${to.word}`;
		const matches = search(direction).filter((t) => named(t, direction));
		const converters = tools.filter(
			(t) =>
				(t.id.endsWith('.convert') ||
					(!t.alias && t.title.includes(' to ')) ||
					['media.frames', 'media.extract-audio', 'media.transcribe'].includes(t.id)) &&
				overlaps([from.type], t.accepts) &&
				overlaps(t.produces, [to.type])
		);
		return result([...exact, ...matches, ...converters], strength);
	}

	const terms = q.size
		? q.terms.filter((w) => !/^\d+$/.test(w)).map((w) => w.replace(/^\d+([km]b)$/, '$1'))
		: q.terms;
	const general = terms.join(' ');
	// Size targets aren't file conversions. Preserve specific presets (e.g. a signature)
	// and match arbitrary limits against the input format, not just example numbers.
	const sized = (is: (id: string) => boolean) =>
		tools.filter(
			(t) =>
				is(t.id) &&
				terms.some((w) => {
					const type = formatType(w);
					return type && accepts(t.accepts, type);
				})
		);
	const increase = q.terms.some((w) => w === 'increase' || w === 'increaser');
	// “A photo larger than 2 MB” can be what somebody needs or what they have, but “no larger than” is a limit.
	const larger =
		q.terms.some((w) => w === 'larger' || w === 'bigger') &&
		!q.terms.includes('compress') &&
		!/\b(?:no|not|never|cannot|(?:ca|do|does|is|must|should|wo)n['’]?t)\b/.test(q.text);
	const targets = q.size && (increase || larger) ? sized((id) => id === 'image.increase') : [];
	if (q.size && !(increase && targets.length))
		targets.push(...sized((id) => id.endsWith('.compress')));
	if (targets.length) return result([...exact, ...targets, ...direct], strength);
	const natural = general && general !== q.term ? search(general) : [];
	const hits = [...new Set([...natural, ...direct])];
	if (exact.length) return result([...exact, ...hits], 'exact');
	if (hits.length) {
		// "Remove pages" is stronger than "remove margins" and "page" in separate fields.
		const phrases =
			terms.length > 1
				? hits.filter((t) =>
						t.keywords.some(
							(key) =>
								key.includes(' ') &&
								` ${general} `.includes(` ${words(key.toLowerCase()).join(' ')} `)
						)
					)
				: [];
		const best = phrases[0] ?? hits[0]!;
		const text = [
			best.id,
			best.title,
			best.summary,
			...best.keywords,
			translate?.(best.title),
			translate?.(best.summary)
		].join(' ');
		const all = normalized(text);
		return result([...phrases, ...hits], terms.every((w) => all.includes(w)) ? 'match' : 'partial');
	}
	if (!loose || terms.length > 12) return result([]);
	const without = (list: string[]) =>
		toolMatches(taskQuery(list.join(' ')), limit, translate, false).hits;
	// “Maker” or “app” says little. Nor does a name no tool has, such as a brand, when enough is left without it.
	const telling = q.terms.filter((w) => !vague.has(w));
	if (q.size) return result(telling.length < q.terms.length ? without(telling) : [], 'partial');
	const known = telling.filter((w) => search(w).length);
	if (telling.some((w) => formatType(w) && !known.includes(w))) return result([]);
	const rest = known.length > 1 || known.length === telling.length ? known : telling;
	if (rest.length && rest.length < terms.length) {
		const found = without(rest);
		if (found.length) return result(found, 'partial');
	}
	if (rest.length < 3 || rest.length > 8) return result([]);

	// A subject like “notification” may not be named in the tool copy. Recover one
	// missing word only when the remaining task still matches, keeping every format.
	const related = rest.flatMap((word, i) =>
		formatType(word) ? [] : without(rest.filter((_, j) => i !== j))
	);
	return result(related, 'partial');
}

export function searchTools(query: string, limit: number, translate?: Lookup): ToolMeta[] {
	return toolMatches(taskQuery(query), limit, translate).hits;
}

/** Put the lightweight form-photo workflow first without changing the Recipes catalogue. */
export const homeRecipes = [...starterRecipes].sort(
	(a, b) => Number(b.id === 'form-upload-photo') - Number(a.id === 'form-upload-photo')
);

/** A handoff must use the entire selection, whether it's a single tool or a recipe's first step. */
export function compatibleTools(files: Pick<TFile, 'type'>[]) {
	return registry.all().filter((t) => takesAll(t, files));
}

function takesAll(t: ToolMeta, files: Pick<TFile, 'type'>[]): boolean {
	if (files.length < (t.minFiles ?? 1) || files.length > (t.maxFiles ?? Infinity)) return false;
	if (!files.every((f) => accepts(t.accepts, f.type))) return false;
	if (t.id === 'utility.application') {
		const pdfs = files.filter((file) => file.type === 'application/pdf').length;
		return pdfs <= 1 && files.length - pdfs <= 2;
	}
	const count = (kind: string) => files.filter((f) => f.type.startsWith(kind)).length;
	// A video and its captions, not two videos or two caption files.
	if (t.id === 'media.subtitles') return count('video/') > 0 && count('video/') < files.length;
	// One thing to work on, plus at most one file to go with it.
	if (t.id === 'media.add-music') return count('video/') === 1;
	if (t.id === 'media.subtitle-editor') return count('video/') === files.length - 1;
	if (t.id === 'media.slideshow') return count('image/') > 0 && count('audio/') <= 1;
	return true;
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
		// Of the tools for any file, several files need this one most.
		if (t.id === 'archive.zip' && files.length > 1) return 199;
		if (t.accepts.includes('*/*')) return 200;
		// Calendars and contacts are text too, but a tool made for them is a better match.
		if (t.accepts.includes('text/*') && !files.every((f) => t.accepts.includes(f.type))) return 150;
		// An app can be unpacked like a ZIP, but what people want to know is whether to install it.
		if (t.id === 'security.apk') return 49;
		// What's in a file with macros comes first. Other documents can be looked at, too, but rarely are.
		if (t.id === 'security.macros')
			return files.every((f) => /macroEnabled/i.test(f.type) && !/binary/i.test(f.type)) ? 49 : 140;
		// A ZIP is more often opened than turned from a chat into a PDF.
		const popular = popularTools[t.category].indexOf(t.id);
		return popular === -1 ? 100 : 50 + popular;
	};
	const recipes = homeRecipes.filter((r) => {
		// Transcribe accepts audio too, but this recipe burns captions into the original videos.
		if (r.id === 'auto-caption-video' && !files.every((f) => f.type.startsWith('video/')))
			return false;
		return tools.some((t) => t.id === r.steps[0]?.tool);
	});
	return { tools: tools.sort((a, b) => rank(a) - rank(b)), recipes, repick };
}

/** Promote a few goals from the already compatible set. No names, dimensions or contents. */
export function dropChoices(files: Pick<TFile, 'type'>[], flattenedFolder = false) {
	const { tools, recipes, repick } = fileSuggestions(files, flattenedFolder);
	const choices = new Map([...tools, ...recipes].map((item) => [item.id, item]));
	const single = files.length === 1;
	let ids: string[] = [];
	if (choices.has('image.compress')) {
		ids = single
			? ['image.compress', 'brand-kit', 'form-upload-photo', 'product-photo-pack']
			: ['pdf.from-images', 'scan-to-searchable-pdf', 'image.compress', 'product-photo-pack'];
	} else if (!single && choices.has('data.merge-sheets')) {
		ids = ['data.merge-sheets', 'data.compare-sheets', 'data.csv-clean', 'office.csv-to-excel'];
	} else if (choices.has('data.csv-clean')) {
		ids = ['data.csv-clean', 'data.csv-json', 'office.csv-to-excel', 'csv-to-api-json'];
	} else if (choices.has('pdf.compress')) {
		ids = single
			? ['pdf.compress', 'pdf.pages', 'pdf.ocr', 'redact-and-share']
			: ['pdf.merge', 'email-ready-pdf', 'pdf.compress', 'locked-documents-zip'];
	} else if (choices.has('media.compress')) {
		ids = ['media.compress', 'media.redact', 'media.frames', 'auto-caption-video'];
	} else if (single && choices.has('pdf.whatsapp') && choices.has('text.count')) {
		// Plain text: notes, or a chat a phone exported.
		ids = ['text.count', 'text.clean', 'pdf.whatsapp', 'media.tts'];
	}
	return {
		goals: ids.map((id) => choices.get(id)).filter((item) => !!item),
		tools: tools.filter((t) => !ids.includes(t.id)),
		recipes: recipes.filter((r) => !ids.includes(r.id)),
		repick
	};
}

/**
 * The files that a next step gets, if it can use them: as a rule, every result. A run on one file (`original`) can make
 * different things of it, and then the tools that `next` names get those they take: the subtitles, not the text beside
 * them. The original goes along if it's something else, like the video that the subtitles belong to.
 */
export function handover<F extends Pick<TFile, 'type'>>(
	next: ToolMeta,
	results: F[],
	tool?: ToolMeta,
	original?: F
): F[] | undefined {
	// The signing studio can take one extracted PNG as ink, not a JPEG or a batch.
	if (next.id === 'pdf.edit-sign' && tool?.id === 'image.signature')
		return results.length === 1 && results[0]!.type === 'image/png' ? results : undefined;
	const choices = [results];
	if (original && tool?.next?.includes(next.id) && !tool.temporary && !tool.privateWorkspace) {
		const taken = results.filter((f) => accepts(next.accepts, f.type));
		choices.unshift(taken);
		if (taken.length && !taken.some((f) => kindOf(f.type) === kindOf(original.type)))
			choices.unshift([original, ...taken]);
	}
	return choices.find((files) => takesAll(next, files));
}

/** What to do next with the results of a run. The tool's own suggestions come first. */
export function resultSuggestions(
	results: Pick<TFile, 'type'>[],
	tool?: ToolMeta,
	original?: Pick<TFile, 'type'>
): ToolMeta[] {
	const own = (tool?.next ?? [])
		.map((id) => registry.require(id))
		.filter((t) => handover(t, results, tool, original));
	const compatible = fileSuggestions(results).tools.filter((t) => t.id !== tool?.id);
	const checks =
		tool?.id === 'office.word-to-pdf' || tool?.id === 'pdf.ocr'
			? ['pdf.resume', 'utility.application']
			: ['utility.application', 'pdf.resume'];
	return [
		...new Set([
			...own,
			...checks.flatMap((id) => compatible.filter((t) => t.id === id)),
			...compatible.filter((t) => t.kind === 'transform')
		])
	].slice(0, 6);
}

/** Bytes a tool's first run downloads before it can start. 0 for tools without a model or engine pack. */
export function firstDownload(ids: string[] = []): number {
	return (
		ids.reduce((n, id) => n + (packDownloads[id] ?? 0), 0) +
		(ids.includes('ocr-eng') ? ENGINE_BYTES.tesseract : 0) +
		(ids.includes('engine-grammar') ? ENGINE_BYTES.harper : 0) +
		// Every other model runs on ONNX; the Office and grammar packs are their own engines.
		(ids.some((id) => !['ocr-eng', 'office', 'engine-grammar'].includes(id))
			? ENGINE_BYTES.onnx
			: 0)
	);
}

/** The same for several tools, or 0 where that depends on what somebody chooses there. */
export function sureDownload(tools: ToolMeta[], but?: string): number {
	if (tools.some((tool) => tool.morePacks)) return 0;
	const packs = new Set(tools.flatMap((tool) => tool.packs ?? []));
	return firstDownload([...packs].filter((id) => id !== but));
}

/** A download worth planning for, on a phone plan say. Smaller ones aren't mentioned on cards. */
const LARGE_DOWNLOAD = 5_000_000;

/** What a tile or link needs to show a tool, without the tool's full metadata. */
export interface ToolCard {
	id: string;
	title: string;
	summary: string;
	icon: string;
	href: string;
	category: ToolMeta['category'];
	/** Only for exceptions: bytes the first run downloads once, when that's a lot. */
	download?: number;
	/** Some choices need more than that. */
	downloadsMore?: true;
	/** Only for exceptions: uses a model that just Google Chrome includes. */
	chrome?: true;
}

/** A tool, or anything else that fits the same card, such as a recipe with a note about its steps. */
export type Tile = Omit<ToolCard, 'category'> &
	Partial<Pick<ToolCard, 'category'>> & { note?: string };

export function toolCard(t: ToolMeta): ToolCard {
	const download = firstDownload(t.packs);
	return {
		id: t.id,
		title: t.title,
		summary: t.summary,
		icon: t.icon,
		href: toolHref(t),
		category: t.category,
		...(download >= LARGE_DOWNLOAD ? { download } : {}),
		...(download >= LARGE_DOWNLOAD && t.morePacks ? { downloadsMore: true } : {}),
		...(t.needs?.includes('chrome-ai') ? { chrome: true } : {})
	};
}

/** What most of these tools download, if that's one and the same: said once, not on each card. */
export function sharedDownload(tools: ToolCard[]): number {
	const sizes = tools.flatMap((t) => t.download ?? []);
	const [size = 0] = sizes;
	return sizes.length > tools.length / 2 && sizes.every((s) => s === size) ? size : 0;
}

/** A recipe step as a recipe card shows it. */
export interface StepInfo {
	title: string;
	icon: string;
	category?: ToolMeta['category'];
}

export function recipeSteps(recipe: Pick<Recipe, 'steps'>): StepInfo[] {
	return recipe.steps
		.map((s) => registry.get(s.tool))
		.filter((t) => !!t)
		.map(({ title, icon, category }) => ({ title, icon, category }));
}

/**
 * Only what the runner shows before a run. Starter pages get this at build time, not every tool's options and SEO.
 * `choices`: for each step, the settings to choose on the page itself (starterChoices).
 */
export function recipeInfo(recipe: Recipe, choices: string[][] = []) {
	const start = recipe.steps[0];
	const first = registry.get(start?.tool ?? '');
	const together = !!first && combines(first, resolveParams(first.params, start?.params));
	const issues = validateRecipe(recipe, registry);
	return {
		first: first
			? {
					title: first.title,
					accepts: first.accepts,
					batch: together ? 'reduce' : first.batch
				}
			: null,
		steps: recipe.steps.map((s, i) => {
			const tool = registry.get(s.tool);
			return {
				title: tool?.title ?? s.tool,
				icon: tool?.icon ?? 'file',
				category: tool?.category,
				href: tool ? toolHref(tool) : null,
				options: parameterLabels(s.tool, s.params, registry),
				choices: (choices[i] ?? []).map((id) => chosen(tool, s.params, id)),
				warnings: issues.flatMap(({ step, level, message }) =>
					step === i && level === 'warning' ? [message] : []
				)
			};
		}),
		errors: issues.filter((issue) => issue.level === 'error'),
		asks: secretFields(recipe, registry),
		...recipePacks(recipe)
	};
}

/** A tool's setting that starts as the recipe has it, and shows even if the tool keeps it under “More options”. */
function chosen(tool: ToolMeta | undefined, params: Params, id: string): ParamSpec {
	const spec = tool?.params.find((p) => p.id === id);
	if (!tool || !spec) throw new Error(`No setting ${id} in ${tool?.id}`);
	const { start: _start, advanced: _advanced, ...shown } = spec;
	return { ...shown, default: resolveParams([spec], params)[id] } as ParamSpec;
}

function recipePacks(recipe: Recipe) {
	const tools = recipe.steps.flatMap((s) => registry.get(s.tool) ?? []);
	const packs = [...new Set(tools.flatMap((tool) => tool.packs ?? []))];
	// The runner names the Office engine and its size separately.
	return { packs, download: sureDownload(tools, 'office') };
}
export type RecipeInfo = ReturnType<typeof recipeInfo>;

/** A starter recipe as its card shows it. */
export interface RecipeCardInfo {
	id: string;
	name: string;
	icon: string;
	description?: string;
	audience: string;
	steps: StepInfo[];
}

export function recipeCard(r: (typeof starterRecipes)[number]): RecipeCardInfo {
	return {
		id: r.id,
		name: r.name,
		icon: starterTask(r.id).icon,
		...(r.description ? { description: r.description } : {}),
		audience: r.audience,
		steps: recipeSteps(r)
	};
}

export const recipeDirectory = starterRecipes.map((r) => {
	const task = starterTask(r.id);
	return {
		...recipeCard(r),
		heading: task.title,
		goal: tasks.find((t) => t.id === r.id)?.title,
		topics: recipeFilters.filter((f) => task.groups.includes(f.value)).map((f) => f.label)
	};
});

/** Tools and workflows share the same first results in the directory and the command menu. */
export function searchCatalogue(
	query: string,
	limit: number,
	translate?: Lookup,
	saved: SavedRecipe[] = []
) {
	const q = taskQuery(query);
	const { hits, strength } = toolMatches(q, limit, translate);
	const actions = hits.map((tool) => ({ kind: 'tool' as const, tool }));
	const recipes = rankRecipes<SearchRecipe>(
		q,
		[...saved.map((r) => personalCard(r, registry)), ...recipeDirectory],
		translate
	).slice(0, q.text ? 5 : 3);
	const best = recipes[0];
	const workflows = recipes.map(({ recipe }) => ({ kind: 'recipe' as const, recipe }));
	// A plain conversion or a single action comes first. Prefer a recipe when it
	// covers the whole task but a converter or a partial tool match covers only part.
	const qualified = q.pair && q.terms.some((w) => !formatType(w));
	const lead =
		best &&
		strength !== 'exact' &&
		(best.exact || q.workflow || strength === 'partial' || qualified);
	if (!q.text) return [...actions, ...workflows];
	return [
		...workflows.slice(0, lead ? 1 : 0),
		...actions.slice(0, 2),
		...workflows.slice(lead ? 1 : 0),
		...actions.slice(2)
	];
}
