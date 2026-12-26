import { phrase, renderMessage, type UiMessage } from './message';
import { overlaps } from './mime';
import type { ToolRegistry } from './registry';
import { resolveParams } from './registry';
import { isSafe } from './settings';
import type { Json, Params } from './types';

export const RECIPE_SCHEMA = 'recipe/1';
export const SHARE_PREFIX = 'r1.';

export interface RecipeStep {
	/** Tool id, e.g. `pdf.compress`. */
	tool: string;
	/** Tool version at authoring time. */
	v: number;
	params: Params;
	onError?: 'stop' | 'skip';
}

export interface Recipe {
	schema: typeof RECIPE_SCHEMA;
	name: string;
	emoji?: string;
	description?: string;
	steps: RecipeStep[];
}

export interface RecipeIssue {
	step: number;
	level: 'error' | 'warning';
	message: UiMessage;
}

const MAX_STEPS = 12;

/** Structural + type validation. Errors block running; warnings are shown inline. */
export function validateRecipe(recipe: Recipe, registry: ToolRegistry): RecipeIssue[] {
	const issues: RecipeIssue[] = [];
	if (!recipe.steps.length) {
		issues.push({ step: -1, level: 'error', message: 'Add at least one step.' });
		return issues;
	}
	if (recipe.steps.length > MAX_STEPS) {
		issues.push({ step: -1, level: 'error', message: phrase('Recipes can have at most {MAX_STEPS} steps.', { MAX_STEPS }) });
	}
	let prevProduces: string[] | null = null;
	recipe.steps.forEach((step, i) => {
		const tool = registry.get(step.tool);
		if (!tool) {
			issues.push({ step: i, level: 'error', message: phrase('Unknown tool "{tool}". It may come from a newer version of Tiffin.', {
				tool: step.tool
			}) });
			prevProduces = null;
			return;
		}
		if (tool.kind !== 'transform') {
			issues.push({ step: i, level: 'error', message: phrase("{title} is interactive and can't run inside a recipe.", {
				title: phrase(tool.title)
			}) });
			prevProduces = null;
			return;
		}
		if (step.v > tool.version) {
			issues.push({ step: i, level: 'warning', message: phrase('{title} was saved with a newer version; some settings may be ignored.', {
				title: phrase(tool.title)
			}) });
		}
		if (prevProduces && !overlaps(prevProduces, tool.accepts)) {
			issues.push({
				step: i,
				level: 'warning',
				message: phrase("{title} can't use the files from the previous step; they'll pass through unchanged.", {
					title: phrase(tool.title)
				})
			});
		}
		prevProduces = tool.produces;
	});
	return issues;
}

/** Normalise params (defaults, coercion) and stamp current tool versions. */
export function normalizeRecipe(recipe: Recipe, registry: ToolRegistry): Recipe {
	return {
		...recipe,
		schema: RECIPE_SCHEMA,
		steps: recipe.steps.map((s) => {
			const tool = registry.get(s.tool);
			if (!tool) return s;
			return { ...s, v: tool.version, params: resolveParams(tool.params, s.params) };
		})
	};
}

/** Remove secret params (passwords) before sharing/exporting. */
export function stripSecrets(recipe: Recipe, registry: ToolRegistry): Recipe {
	return {
		...recipe,
		steps: recipe.steps.map((s) => {
			const tool = registry.get(s.tool);
			if (!tool) return s;
			const secret = new Set(tool.params.filter((p) => p.secret).map((p) => p.id));
			const params: Params = {};
			for (const [k, v] of Object.entries(s.params)) if (!secret.has(k)) params[k] = v;
			return { ...s, params };
		})
	};
}

/** Params that must be asked for when a shared recipe is run (secrets are never shared). */
export function secretFields(recipe: Recipe, registry: ToolRegistry) {
	const out: { step: number; param: string; label: UiMessage; required: boolean }[] = [];
	recipe.steps.forEach((s, i) => {
		const tool = registry.get(s.tool);
		if (!tool) return;
		for (const p of tool.params) {
			if (p.secret && !s.params[p.id]) out.push({
				step: i, param: p.id, required: !!p.required,
				label: phrase('{tool}: {field}', { tool: phrase(tool.title), field: phrase(p.label) })
			});
		}
	});
	return out;
}

export function missingSecrets(recipe: Recipe, registry: ToolRegistry) {
	return secretFields(recipe, registry).map((field) => ({ ...field, label: renderMessage(field.label) }));
}

function toBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const body = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
	return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Compact wire form: short keys keep links small. */
interface Wire {
	n: string;
	e?: string;
	d?: string;
	s: [string, number, Params, ('stop' | 'skip')?][];
}

/** `r1.<base64url(deflate-raw(json))>` — goes in the URL *fragment*, which is never sent to servers. */
export async function encodeRecipe(recipe: Recipe, registry: ToolRegistry): Promise<string> {
	const clean = stripSecrets(recipe, registry);
	const wire: Wire = {
		n: clean.name,
		...(clean.emoji ? { e: clean.emoji } : {}),
		...(clean.description ? { d: clean.description } : {}),
		s: clean.steps.map((s) => (s.onError ? [s.tool, s.v, s.params, s.onError] : [s.tool, s.v, s.params]))
	};
	const json = new TextEncoder().encode(JSON.stringify(wire));
	const packed = await pipeThrough(json, new CompressionStream('deflate-raw'));
	return SHARE_PREFIX + toBase64Url(packed);
}

const MAX_SHARE_CHARS = 8192;

export async function decodeRecipe(code: string): Promise<Recipe> {
	const raw = code.trim().replace(/^#/, '');
	if (!raw.startsWith(SHARE_PREFIX)) throw new Error('This link is not a Tiffin recipe.');
	if (raw.length > MAX_SHARE_CHARS) throw new Error('This recipe link is too long.');
	let wire: Wire;
	try {
		const bytes = await pipeThrough(fromBase64Url(raw.slice(SHARE_PREFIX.length)), new DecompressionStream('deflate-raw'));
		wire = JSON.parse(new TextDecoder().decode(bytes)) as Wire;
	} catch {
		throw new Error('This recipe link is damaged or incomplete.');
	}
	if (!wire || typeof wire.n !== 'string' || !Array.isArray(wire.s)) {
		throw new Error('This recipe link is damaged or incomplete.');
	}
	return {
		schema: RECIPE_SCHEMA,
		name: wire.n.slice(0, 80),
		...(wire.e ? { emoji: String(wire.e).slice(0, 8) } : {}),
		...(wire.d ? { description: String(wire.d).slice(0, 280) } : {}),
		steps: wire.s.slice(0, MAX_STEPS).map((t) => ({
			tool: String(t[0]),
			v: Number(t[1]) || 1,
			params: isParams(t[2]) ? t[2] : {},
			...(t[3] === 'skip' || t[3] === 'stop' ? { onError: t[3] } : {})
		}))
	};
}

function isParams(v: unknown): v is Params {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Human summary of a step's non-default params, e.g. "Target 18 MB · Strip metadata". */
export function describeParams(toolId: string, params: Params, registry: ToolRegistry): string {
	return parameterLabels(toolId, params, registry).map((message) => renderMessage(message)).join(' · ');
}

export function parameterLabels(toolId: string, params: Params, registry: ToolRegistry): UiMessage[] {
	const tool = registry.get(toolId);
	if (!tool) return [];
	const parts: UiMessage[] = [];
	for (const spec of tool.params) {
		if (spec.secret || spec.hidden) continue;
		const v: Json | undefined = params[spec.id];
		if (v === undefined || v === spec.default) continue;
		// A recipe can come from somebody else. What it protects less than usual has to be seen.
		const weaker = !isSafe(spec, v);
		if (spec.advanced && !weaker) continue;
		if (spec.type === 'boolean') {
			if (v) parts.push(spec.label);
			else if (weaker) parts.push(phrase('{label}: {value}', { label: phrase(spec.label), value: phrase('No') }));
		} else if (spec.type === 'select') {
			parts.push(spec.options.find((o) => o.value === v)?.label ?? phrase('{value}', { value: String(v) }));
		} else if (spec.type === 'number' || spec.type === 'range') {
			parts.push(phrase('{label} {value}', { label: phrase(spec.label), value: `${String(v)}${spec.unit ? ` ${spec.unit}` : ''}` }));
		} else if (typeof v === 'string' && v) {
			parts.push(phrase('{label}: {value}', { label: phrase(spec.label), value: v.length > 24 ? v.slice(0, 24) + '…' : v }));
		}
	}
	return parts;
}
