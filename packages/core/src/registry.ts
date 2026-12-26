import { accepts, overlaps } from './mime';
import type { Category, Json, ParamSpec, Params, ToolMeta } from './types';

type Lookup = (source: string) => string;
const original: Lookup = (s) => s;

/** Text as it's compared in a search. Many people type Hindi without the dot under a letter: फोटो for फ़ोटो. */
export const searchable = (text: string) => text.toLowerCase().normalize('NFC').replace(/\u093c/g, '');

export class ToolRegistry {
	private tools = new Map<string, ToolMeta>();
	private indexes?: WeakMap<Lookup, SearchEntry[]>;

	constructor(metas: ToolMeta[] = []) {
		for (const m of metas) this.register(m);
	}

	register(meta: ToolMeta): void {
		if (this.tools.has(meta.id)) throw new Error(`Duplicate tool id: ${meta.id}`);
		if (meta.temporary && meta.kind !== 'studio') throw new Error(`Temporary tools must be studios: ${meta.id}`);
		const ids = new Set<string>();
		for (const p of meta.params) {
			if (ids.has(p.id)) throw new Error(`Duplicate param ${p.id} in ${meta.id}`);
			ids.add(p.id);
		}
		this.tools.set(meta.id, meta);
		this.indexes = undefined;
	}

	get(id: string): ToolMeta | undefined {
		return this.tools.get(id);
	}

	require(id: string): ToolMeta {
		const t = this.tools.get(id);
		if (!t) throw new Error(`Unknown tool: ${id}`);
		return t;
	}

	all(): ToolMeta[] {
		return [...this.tools.values()];
	}

	byCategory(category: Category): ToolMeta[] {
		return this.all().filter((t) => t.category === category);
	}

	/** Transform tools that can take a file of this MIME type. */
	forMime(mime: string): ToolMeta[] {
		return this.all().filter((t) => t.kind === 'transform' && t.accepts.length > 0 && accepts(t.accepts, mime));
	}

	/** Tools that can follow `tool` in a recipe. */
	nextSteps(tool: ToolMeta): ToolMeta[] {
		return this.all().filter(
			(t) => t.kind === 'transform' && t.id !== tool.id && overlaps(tool.produces, t.accepts)
		);
	}

	/** A language pack supplies a stable lookup function. Don't retain it after a switch. */
	search(query: string, limit = 20, translate: Lookup = original): ToolMeta[] {
		const q = searchable(query.trim());
		if (!q) return this.all().slice(0, limit);
		const indexes = (this.indexes ??= new WeakMap<Lookup, SearchEntry[]>());
		let index = indexes.get(translate);
		if (!index) {
			index = this.all().map((tool) => searchEntry(tool, translate));
			indexes.set(translate, index);
		}
		const terms = q.split(/\s+/);
		// Only a word that no tool has can be a typo. “Font” isn't a slip for “form”.
		const slips = new Set(terms.filter((term) => !index.some((entry) => matchTerm(entry, term))));
		const scored = index
			.map((entry) => ({ t: entry.tool, score: scoreTool(entry, q, terms, slips) }))
			.filter((x) => x.score > 0)
			.sort((a, b) => b.score - a.score);
		return scored.slice(0, limit).map((x) => x.t);
	}
}

function searchEntry(tool: ToolMeta, translate: Lookup) {
	const titles = [searchable(tool.title)];
	const keywords = tool.keywords.map(searchable);
	const hay = [tool.id, searchable(tool.summary), ...keywords];
	if (translate !== original) {
		titles.push(searchable(translate(tool.title)));
		hay.push(searchable(translate(tool.summary)));
	}
	hay.push(...titles);
	const words = titles.flatMap((title) => title.split(/[\s-]/));
	const all = [...new Set(hay.flatMap((h) => h.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []))];
	const exact = titles.map((title) => title.replace(/\s+/g, ' '));
	return { tool, titles, keywords, hay, words, all, exact };
}
type SearchEntry = ReturnType<typeof searchEntry>;

function scoreTool(entry: SearchEntry, query: string, terms: string[], slips: ReadonlySet<string>): number {
	// Opposite conversion directions can have exactly the same words in either language.
	if (entry.exact.includes(query)) return 12 * terms.length + 1;
	let score = 0;
	for (const term of terms) {
		const best = slips.has(term) ? matchSlip(entry, term) : matchTerm(entry, term);
		if (best === 0) return 0;
		score += best;
	}
	return score;
}

function matchTerm({ titles, keywords, hay, words, all }: SearchEntry, term: string): number {
	if (titles.includes(term)) return 12;
	if (titles.some((title) => title.startsWith(term))) return 9;
	if (words.some((w) => w.startsWith(term))) return 7;
	if (keywords.includes(term)) return 6;
	// Short Latin words are inside many others: “hra” in “phrase”, “rent” in “different”. Some scripts have no spaces.
	const inside = /^[a-z0-9]+$/.test(term) ? all.some((w) => w.startsWith(term) || (term.length > 4 && w.includes(term))) : hay.some((h) => h.includes(term));
	return inside ? 3 : 0;
}

function matchSlip({ titles, words, all }: SearchEntry, term: string): number {
	const slip = (word: string) => isSlip(term, word);
	if (titles.some((title) => slip(title.split(' ')[0]!))) return 3;
	return words.some(slip) ? 2 : all.some(slip) ? 1 : 0;
}

/**
 * One letter missing, too many, wrong or swapped with the next, and two of these in a long word. Someone who is still
 * typing has only the start of the word. Some people leave out the vowels: “rsz” is resize.
 */
function isSlip(term: string, word: string): boolean {
	if (term.length < 3 || term[0] !== word[0]) return false;
	if (/^.[^aeiou]+$/.test(term) && (word[0] + word.slice(1).replace(/[aeiou]/g, '')).startsWith(term)) return true;
	if (term.length < 4) return false;
	const most = term.length < 8 ? 1 : 2;
	if (word.length < term.length - most) return false;
	const start = word.slice(0, term.length + most);
	let before: number[] = [];
	let row = Array.from({ length: start.length + 1 }, (_, i) => i);
	for (let i = 1; i <= term.length; i++) {
		const next = [i];
		for (let j = 1; j <= start.length; j++) {
			const swapped = i > 1 && j > 1 && term[i - 1] === start[j - 2] && term[i - 2] === start[j - 1];
			next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (term[i - 1] === start[j - 1] ? 0 : 1), swapped ? before[j - 2]! + 1 : Infinity));
		}
		before = row;
		row = next;
	}
	return term.length > 4 ? Math.min(...row) <= most : start === word && row.at(-1)! <= most;
}

/** Does this run belong on the page rather than in a worker? */
export function runsOnPage(tool: Pick<ToolMeta, 'env' | 'mainWhen'>, params: Params): boolean {
	return tool.env === 'main' || (!!tool.mainWhen && params[tool.mainWhen.param] === tool.mainWhen.equals);
}

/** Fill defaults and coerce values to the declared param types. Unknown keys are dropped. */
export function resolveParams(specs: ParamSpec[], given: Params = {}): Params {
	const out: Params = {};
	for (const spec of specs) {
		const raw = given[spec.id];
		out[spec.id] = coerce(spec, raw);
	}
	return out;
}

/** The settings a tool's own page starts with. */
export function startParams(specs: ParamSpec[]): Params {
	return resolveParams(specs, Object.fromEntries(specs.map(({ id, start }) => [id, start ?? null])));
}

function coerce(spec: ParamSpec, raw: Json | undefined): Json {
	if (raw === undefined || raw === null) return spec.default;
	switch (spec.type) {
		case 'number':
		case 'range': {
			const n = typeof raw === 'number' ? raw : Number(raw);
			if (!Number.isFinite(n)) return spec.default;
			let v = n;
			if (spec.min !== undefined) v = Math.max(spec.min, v);
			if (spec.max !== undefined) v = Math.min(spec.max, v);
			return v;
		}
		case 'boolean':
			return typeof raw === 'boolean' ? raw : raw === 'true';
		case 'select': {
			const s = String(raw);
			return spec.options.some((o) => o.value === s) ? s : spec.default;
		}
		case 'color': {
			// Tools write colours into files as they are, and a shared recipe can say anything.
			const s = String(raw);
			return /^#(?:[0-9a-f]{3,4}){1,2}$/i.test(s) ? s : spec.default;
		}
		default:
			return typeof raw === 'string' ? raw : String(raw);
	}
}

/** With these settings, does the tool make one result from all its files instead of one per file? */
export function combines({ batch, combine }: Pick<ToolMeta, 'batch' | 'combine'>, params: Params): boolean {
	return batch === 'reduce' || (!!combine && params[combine.when] === combine.equals);
}

/** Is this param currently visible/active given the other values? */
export function paramActive(spec: ParamSpec, values: Params): boolean {
	if (!spec.showIf) return true;
	const v = values[spec.showIf.param];
	const eq = spec.showIf.equals;
	return Array.isArray(eq) ? eq.some((e) => e === v) : eq === v;
}
