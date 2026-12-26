import { paramActive, resolveParams, startParams } from './registry';
import type { Json, Params, ParamSpec, ToolMeta } from './types';

type Tool = Pick<ToolMeta, 'kind' | 'privateWorkspace' | 'params'>;

/** Whether a setting that protects somebody protects at least as well as it usually does. Always true for the others. */
export function isSafe({ guard, start, default: usual }: ParamSpec, value: unknown): boolean {
	if (!guard) return true;
	if (guard === 'on' || guard === 'off') return value === (guard === 'on');
	return guard === 'up' ? Number(value) >= Number(start ?? usual) : guard.includes(String(value));
}

/**
 * The settings of a file tool that a link may carry and an AI assistant may set: its closed choices, numbers and colours.
 * Never typed text, passwords or what the tool's own editor took from a file, and nothing of a private workspace. Those with
 * a `guard` can only be set to a safe value.
 */
export function linkSettings({ kind, privateWorkspace, params }: Tool): ParamSpec[] {
	if (kind !== 'transform' || privateWorkspace) return [];
	return params.filter((p) => !p.secret && !p.hidden && ['select', 'boolean', 'number', 'range', 'color'].includes(p.type));
}

/** The value, if the setting can have exactly this one. */
function checked(spec: ParamSpec, raw: unknown): Json | undefined {
	const text = String(raw);
	switch (spec.type) {
		case 'select':
			return spec.options.find((option) => option.value === text)?.value;
		case 'boolean':
			return text === 'true' ? true : text === 'false' ? false : undefined;
		case 'color':
			return /^#[\da-f]{6}$/i.test(text) ? text.toLowerCase() : undefined;
		case 'number':
		case 'range': {
			const value = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
			return value >= (spec.min ?? -Infinity) && value <= (spec.max ?? Infinity) ? value : undefined;
		}
	}
}

/** The valid ones among settings from a link (`#mode=target&targetKB=50`) or from an assistant. */
export function readSettings(tool: Tool, given: string | Record<string, unknown>): Params {
	const values = typeof given === 'string' ? Object.fromEntries(new URLSearchParams(given.replace(/^#/, ''))) : given;
	const found: Params = {};
	for (const spec of linkSettings(tool)) {
		const value = Object.hasOwn(values, spec.id) ? checked(spec, values[spec.id]) : undefined;
		if (value !== undefined && isSafe(spec, value)) found[spec.id] = value;
	}
	return found;
}

/**
 * How an open tool is set after a link brought settings: these, and the usual ones for the rest that a link can carry. What
 * was typed or marked by then stays, and what protects somebody only gets stricter.
 */
export function applySettings(tool: Tool, current: Params, given: Params): Params {
	const start = startParams(tool.params);
	const next = { ...current };
	for (const spec of linkSettings(tool)) {
		const value = given[spec.id];
		if (!spec.guard) next[spec.id] = value ?? start[spec.id]!;
		else if (value === undefined) continue;
		else if (!isSafe(spec, current[spec.id])) next[spec.id] = value;
		else if (spec.guard === 'up') next[spec.id] = Math.max(Number(current[spec.id]), Number(value));
	}
	return next;
}

/** The current settings as a link carries them: what a run would use, where that isn't what the tool starts with. */
export function writeSettings(tool: Tool, params: Params): string {
	const [start, used] = [startParams(tool.params), resolveParams(tool.params, params)];
	const out = new URLSearchParams();
	for (const spec of linkSettings(tool))
		if (used[spec.id] !== start[spec.id] && paramActive(spec, used) && isSafe(spec, used[spec.id])) out.set(spec.id, String(used[spec.id]));
	return out.toString();
}
