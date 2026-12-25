import { accepts, overlaps } from './mime';
import type { Category, Json, ParamSpec, Params, ToolMeta } from './types';

type Lookup = (source: string) => string;
const original: Lookup = (s) => s;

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
		const q = query.trim().toLowerCase();
		if (!q) return this.all().slice(0, limit);
		const indexes = (this.indexes ??= new WeakMap<Lookup, SearchEntry[]>());
		let index = indexes.get(translate);
		if (!index) {
			index = this.all().map((tool) => searchEntry(tool, translate));
			indexes.set(translate, index);
		}
		const terms = q.split(/\s+/);
		const scored = index
			.map((entry) => ({ t: entry.tool, score: scoreTool(entry, q, terms) }))
			.filter((x) => x.score > 0)
			.sort((a, b) => b.score - a.score);
		return scored.slice(0, limit).map((x) => x.t);
	}
}

function searchEntry(tool: ToolMeta, translate: Lookup) {
	const titles = [tool.title.toLowerCase()];
	const keywords = tool.keywords.map((k) => k.toLowerCase());
	const hay = [tool.id, tool.summary.toLowerCase(), ...keywords];
	if (translate !== original) {
		titles.push(translate(tool.title).toLowerCase());
		hay.push(translate(tool.summary).toLowerCase());
	}
	hay.push(...titles);
	const words = titles.flatMap((title) => title.split(/[\s-]/));
	const exact = titles.map((title) => title.replace(/\s+/g, ' '));
	return { tool, titles, keywords, hay, words, exact };
}
type SearchEntry = ReturnType<typeof searchEntry>;

function scoreTool({ titles, keywords, hay, words, exact }: SearchEntry, query: string, terms: string[]): number {
	// Opposite conversion directions can have exactly the same words in either language.
	if (exact.includes(query)) return 12 * terms.length + 1;
	let score = 0;
	for (const term of terms) {
		let best = 0;
		if (titles.includes(term)) best = 12;
		else if (titles.some((title) => title.startsWith(term))) best = 9;
		else if (words.some((w) => w.startsWith(term))) best = 7;
		else if (keywords.includes(term)) best = 6;
		else if (hay.some((h) => h.includes(term))) best = 3;
		else if (titles.some((title) => subsequence(term, title))) best = 1;
		if (best === 0) return 0;
		score += best;
	}
	return score;
}

function subsequence(needle: string, hay: string): boolean {
	let i = 0;
	for (const ch of hay) if (ch === needle[i]) i++;
	return i === needle.length;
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
