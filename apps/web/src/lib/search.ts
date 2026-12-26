import { mimeFromName, searchable, type ToolRegistry } from '@tiffin/core';
import { recipeIcon } from './recipes/icons';
import type { SavedRecipe } from './stores/recipes.svelte';

export type Lookup = (source: string) => string;

// Keep the literal query for exact matches, especially in the active language. These
// reductions are for task wording, not a replacement for titles or ordered keywords.
const filler = new Set([
	...'a an the my your this these it them how can i do please want need make create turn file'.split(
		' '
	),
	...'to into as from on in by for at of with and then under below than less online free'.split(
		' '
	),
	...'two three several multiple many some all'.split(' ')
]);
/** “Two files” is just a number of them, but “two sided” and “two factor” are something else. */
const isPair = (word: string, next = '') => word === 'two' && /^(?:sided?|factor|step)$/.test(next);
/** Words people add to what they look for. A tool can still be called one of them. */
export const vague = new Set([
	...'maker builder creator generator tool app software website download ai best good new'.split(
		' '
	),
	...'simple easy fast professional pro service template document'.split(' ')
]);
const synonyms = new Map([
	['combine', 'merge'],
	['join', 'merge'],
	['smaller', 'compress'],
	['shrink', 'compress'],
	['reduce', 'compress'],
	['picture', 'photo'],
	['clip', 'video'],
	['scanned', 'scan'],
	['hide', 'redact'],
	['cover', 'redact'],
	['mask', 'redact'],
	['export', 'convert'],
	['cleanup', 'clean'],
	['jpeg', 'jpg'],
	['color', 'colour']
]);

export function normalized(text: string) {
	return searchable(text.normalize('NFKC').trim()).replace(/\s+/g, ' ');
}

function compact(text: string) {
	return normalized(text)
		.replace(/(\d)\s*(?:kib|kb|kilobytes?)\b/g, '$1kb')
		.replace(/(\d)\s*(?:mib|mb|megabytes?)\b/g, '$1mb')
		.replace(/\bto (?=\d+(?:[.,]\d+)?[km]b\b)/g, '');
}

export function words(text: string) {
	// Combining marks belong to the word, including in Indic scripts.
	const tokens = text.replace(/->|=>|→/g, ' to ').replace(/\bclean up\b/g, 'clean');
	return (tokens.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((w) => {
		const word = /^[a-z]{2,}[^siu]s$/.test(w) ? w.slice(0, -1) : w;
		return synonyms.get(word) ?? word;
	});
}

const formats = new Map([
	['word', 'docx'],
	['excel', 'xlsx'],
	['spreadsheet', 'xlsx'],
	['powerpoint', 'pptx'],
	['text', 'txt'],
	['photo', 'image/*'],
	['image', 'image/*'],
	['video', 'video/*'],
	['audio', 'audio/*']
]);

export function formatType(word: string) {
	const ext = formats.get(word) ?? word;
	const type = ext.endsWith('/*') ? ext : mimeFromName(`file.${ext}`);
	return typeof type === 'string' && type !== 'application/octet-stream' ? type : undefined;
}

function conversion(tokens: string[]) {
	// Skip introductory “how to…” and prefer a specific format in “HEIC photos”.
	const named = tokens.flatMap((word, index) => {
		const type = formatType(word);
		return type ? [{ word, type, index }] : [];
	});
	const first = named[0];
	if (!first || named.length < 2) return;
	const at = tokens.findIndex(
		(t, i) => i > first.index && ['to', 'into', 'as', 'from'].includes(t)
	);
	const explicit = named.filter((f) => !formats.has(f.word));
	// Two explicit extensions also occur as a bare pair, e.g. "CSV / JSON".
	if (at < 0 && explicit.length !== 2) return;
	const left = explicit.find((f) => f.index < at) ?? first;
	const right =
		at < 0 ? explicit[1] : (explicit.find((f) => f.index > at) ?? named.find((f) => f.index > at));
	if (!left || !right || left.type === right.type) return;
	return tokens[at] === 'from' ? { from: right, to: left } : { from: left, to: right };
}

export function taskQuery(typed: string) {
	// Nobody describes a task in more words than this. It's text that was pasted by mistake.
	const query = typed.slice(0, 300);
	const text = normalized(query);
	const term = compact(query);
	const tokens = words(term);
	const workflow = tokens.includes('recipe') || tokens.includes('workflow');
	const pair = conversion(tokens);
	const kept = new Set(tokens.filter((w, i) => !filler.has(w) || isPair(w, tokens[i + 1])));
	const terms = [...kept].filter(
		(w) =>
			w !== 'recipe' &&
			w !== 'workflow' &&
			!(pair && ['convert', 'converter', 'format', 'one', 'single'].includes(w))
	);
	return { text, term, terms, workflow, pair, size: /\d[mk]b\b/.test(term) };
}
export type TaskQuery = ReturnType<typeof taskQuery>;

export interface SearchRecipe {
	id: string;
	name: string;
	icon: string;
	description?: string;
	heading?: string;
	goal?: string;
	audience?: string;
	topics?: string[];
	steps: { title: string }[];
}

export function personalCard(r: SavedRecipe, registry?: ToolRegistry) {
	const { id, name, description, emoji, updated, runs, pinned } = r;
	return {
		id,
		name,
		description,
		icon: recipeIcon(emoji),
		updated,
		runs,
		pinned,
		steps: r.steps.map((s) => ({ title: registry?.get(s.tool)?.title ?? s.tool }))
	};
}

/** The same ranking works on prerendered cards and in the menu. Never index step settings. */
export function rankRecipes<T extends SearchRecipe>(q: TaskQuery, recipes: T[], lookup?: Lookup) {
	const labels = (s: string) => (lookup ? [s, lookup(s)] : [s]);
	return recipes
		.flatMap((recipe) => {
			const hit = (score: number, exact = false) => [{ recipe, score, exact }];
			if (!q.text) return hit(0);
			// Personal names and descriptions are user text, never translation keys.
			const titles = recipe.heading
				? [
						...labels(recipe.name),
						...labels(recipe.heading),
						...(recipe.goal ? labels(recipe.goal) : [])
					]
				: [recipe.name];
			const names = titles.map(normalized);
			if (names.includes(q.text)) return hit(recipe.heading ? 1 : 0, true);
			const steps = recipe.steps.flatMap((s) => labels(s.title));
			const details = recipe.heading
				? [recipe.description, recipe.audience, ...(recipe.topics ?? [])].flatMap((s) =>
						s ? labels(s) : []
					)
				: [recipe.description ?? ''];
			if (!q.terms.length) return names.some((s) => s.includes(q.text)) ? hit(1) : [];
			const fields = [...titles, ...steps, ...details].map((s) => words(compact(s)));
			const pair = q.pair;
			// Don't let a shared vocabulary turn JSON → CSV into a CSV → JSON recipe.
			if (
				pair &&
				!fields.some((field) => {
					const direction = conversion(field);
					return direction?.from.type === pair.from.type && direction.to.type === pair.to.type;
				})
			)
				return [];
			const titleWords = fields.slice(0, titles.length).flat();
			const stepWords = fields.slice(titles.length, titles.length + steps.length).flat();
			const all = fields.flat();
			let score = names.some((s) => s.includes(q.text)) ? 8 : 0;
			for (const term of q.terms) {
				const matches = (w: string) => w.startsWith(term) || (term === 'image' && w === 'photo');
				if (titleWords.some(matches)) score += 4;
				else if (stepWords.some(matches)) score += 3;
				else if (all.some(matches)) score++;
				else return [];
			}
			return hit(score);
		})
		.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
}
