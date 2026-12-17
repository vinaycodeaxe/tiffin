import { ToolError } from '@tiffin/core';

export type JsonNode =
	| { kind: 'array'; items: JsonNode[] }
	| { kind: 'object'; pairs: [string, JsonNode][] }
	| { kind: 'scalar'; raw: string; field: string };

export function childPath(path: string, key: string | number) {
	if (typeof key === 'number') return `${path}[${key}]`;
	return /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

/** Validate with the native parser, but retain number tokens, key spellings and order. */
export function jsonTree(text: string, onField?: (path: string, property: boolean, container: boolean) => void): JsonNode {
	const source = text.replace(/^\uFEFF/, '');
	try {
		JSON.parse(source);
	} catch {
		throw new ToolError('Check the JSON syntax first.');
	}
	const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g);
	const next = (): string => tokens.next().value?.[0] ?? '';
	let token = next();
	function take() {
		const current = token;
		token = next();
		return current;
	}
	let values = 0;
	function visit(path: string, depth: number, property: boolean): JsonNode {
		if (depth > 48 || path.length > 1024) throw new ToolError('Use shorter JSON paths with up to 48 levels.');
		if (++values > 100_000) throw new ToolError('Use at most 100,000 JSON values.');
		const raw = take();
		onField?.(path, property, raw === '[' || raw === '{');
		if (raw === '[') {
			const items: JsonNode[] = [];
			while (token !== ']') {
				items.push(visit(path + '[*]', depth + 1, false));
				if (token === ',') take();
			}
			take();
			return { kind: 'array', items };
		}
		if (raw === '{') {
			const pairs: [string, JsonNode][] = [];
			const seen = new Set<string>();
			while (token !== '}') {
				const key = take();
				const name = JSON.parse(key) as string;
				if (seen.has(name)) throw new ToolError('Duplicate JSON keys are ambiguous. Use unique keys in each object.');
				seen.add(name);
				take(); // colon
				const segment = /^[A-Za-z_]\w*$/.test(name) ? '.' + name : `[${JSON.stringify(name)}]`;
				pairs.push([key, visit(path + segment, depth + 1, true)]);
				if (token === ',') take();
			}
			take();
			return { kind: 'object', pairs };
		}
		return { kind: 'scalar', field: path, raw };
	}
	return visit('$', 0, false);
}
