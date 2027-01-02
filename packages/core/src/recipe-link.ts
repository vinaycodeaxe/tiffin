// Every tool page can make a recipe link. Reading and checking recipes (recipe.ts) stays out of its first load this way.
import type { Recipe } from './recipe';
import type { ToolRegistry } from './registry';
import type { Params } from './types';

export const SHARE_PREFIX = 'r1.';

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

function toBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const body = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
	return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Compact wire form: short keys keep links small. */
export interface Wire {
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
