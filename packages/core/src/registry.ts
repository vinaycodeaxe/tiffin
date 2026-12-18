import { accepts, overlaps } from './mime';
import type { Category, Json, ParamSpec, Params, ToolMeta } from './types';

export class ToolRegistry {
	private tools = new Map<string, ToolMeta>();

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

	/** Small fuzzy search over titles, ids, keywords and summaries. */
	search(query: string, limit = 20, translate?: (source: string) => string): ToolMeta[] {
		const q = query.trim().toLowerCase();
		if (!q) return this.all().slice(0, limit);
		const terms = q.split(/\s+/);
		const scored = this.all()
			.map((t) => ({ t, score: scoreTool(t, q, terms, translate) }))
			.filter((x) => x.score > 0)
			.sort((a, b) => b.score - a.score);
		return scored.slice(0, limit).map((x) => x.t);
	}
}

function scoreTool(t: ToolMeta, query: string, terms: string[], translate?: (source: string) => string): number {
	const titles = [t.title.toLowerCase()];
	const hay = [t.id, t.summary.toLowerCase(), ...t.keywords.map((k) => k.toLowerCase())];
	if (translate) {
		titles.push(translate(t.title).toLowerCase());
		hay.push(translate(t.summary).toLowerCase());
	}
	// Opposite conversion directions can have exactly the same words in either language.
	if (titles.some((title) => title.replace(/\s+/g, ' ') === query)) return 12 * terms.length + 1;
	hay.push(...titles);
	let score = 0;
	for (const term of terms) {
		let best = 0;
		if (titles.includes(term)) best = 12;
		else if (titles.some((title) => title.startsWith(term))) best = 9;
		else if (titles.some((title) => title.split(/[\s-]/).some((w) => w.startsWith(term)))) best = 7;
		else if (t.keywords.some((k) => k.toLowerCase() === term)) best = 6;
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

/** Fill defaults and coerce values to the declared param types. Unknown keys are dropped. */
export function resolveParams(specs: ParamSpec[], given: Params = {}): Params {
	const out: Params = {};
	for (const spec of specs) {
		const raw = given[spec.id];
		out[spec.id] = coerce(spec, raw);
	}
	return out;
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
		default:
			return typeof raw === 'string' ? raw : String(raw);
	}
}

/** Is this param currently visible/active given the other values? */
export function paramActive(spec: ParamSpec, values: Params): boolean {
	if (!spec.showIf) return true;
	const v = values[spec.showIf.param];
	const eq = spec.showIf.equals;
	return Array.isArray(eq) ? eq.some((e) => e === v) : eq === v;
}
