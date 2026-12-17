import { ToolError } from '@tiffin/core';
import { checkText, MAX_INPUT } from './csv-check';
import { childPath, jsonTree, type JsonNode } from './json-tree';

export type JsonAction = 'flatten' | 'expand' | 'query' | 'escape' | 'unescape';

function write(node: JsonNode): string {
	if (node.kind === 'scalar') return node.raw;
	if (node.kind === 'array') return '[' + node.items.map(write).join(',') + ']';
	return '{' + node.pairs.map(([key, value]) => key + ':' + write(value)).join(',') + '}';
}

function flatten(root: JsonNode) {
	const fields: string[] = [];
	let length = 0;
	function visit(node: JsonNode, path: string) {
		if (JSON.stringify(path).length + 3 > 1024) throw new ToolError('Use shorter paths so the flattened keys can be expanded.');
		if (node.kind === 'array' && node.items.length) {
			node.items.forEach((item, i) => visit(item, childPath(path, i)));
		} else if (node.kind === 'object' && node.pairs.length) {
			for (const [key, item] of node.pairs) visit(item, childPath(path, JSON.parse(key) as string));
		} else {
			// Empty containers are values too: otherwise their type and position would be lost.
			const field = `  ${JSON.stringify(path)}: ${write(node)}`;
			length += field.length;
			if (length > MAX_INPUT) throw new ToolError('The flattened paths exceed 1 MiB. Use a smaller document.');
			fields.push(field);
		}
	}
	visit(root, '$');
	return '{\n' + fields.join(',\n') + '\n}';
}

type Segment = string | number;

/** Only a complete literal path is accepted. null denotes an array wildcard, not the key "*". */
export function pathParts(path: string): (Segment | null)[] {
	const invalid = () => new ToolError('Use $ followed by .key, ["literal key"], [index] or [*]. No expressions.');
	if (!path.startsWith('$') || path.length > 1024) throw invalid();
	const part = /\.([A-Za-z_$][\w$]*)|\[(0|[1-9]\d{0,4}|\*|"(?:[^"\\]|\\.)*")\]/y;
	const parts: (Segment | null)[] = [];
	part.lastIndex = 1;
	while (part.lastIndex < path.length) {
		const match = part.exec(path);
		if (!match || parts.length >= 48) throw invalid();
		if (match[1]) parts.push(match[1]);
		else if (match[2] === '*') parts.push(null);
		else {
			try {
				parts.push(JSON.parse(match[2]!) as Segment);
			} catch {
				throw invalid();
			}
		}
	}
	return parts;
}

function expand(root: JsonNode) {
	if (root.kind !== 'object' || !root.pairs.length)
		throw new ToolError('Use a non-empty object of paths from Flatten.');
	interface Branch {
		children: Map<Segment, Branch>;
		value?: string;
		array?: boolean;
	}
	const tree: Branch = { children: new Map() };
	const conflict = () => new ToolError('Conflicting paths: check for repeated keys, overlapping values or mixed array and object paths.');
	let nodes = 1;
	for (const [key, value] of root.pairs) {
		if ((value.kind === 'array' && value.items.length) || (value.kind === 'object' && value.pairs.length))
			throw new ToolError('Use only scalar values or empty arrays and objects at the ends of paths.');
		let branch = tree;
		for (const part of pathParts(JSON.parse(key) as string)) {
			if (part === null) throw new ToolError('Expand needs explicit indexes, not wildcards.');
			const array = typeof part === 'number';
			if (branch.value !== undefined || (branch.array !== undefined && branch.array !== array)) throw conflict();
			branch.array = array;
			let child = branch.children.get(part);
			if (!child) {
				if (++nodes > 100_000) throw new ToolError('Expansion exceeds 100,000 values.');
				child = { children: new Map() };
				branch.children.set(part, child);
			}
			branch = child;
		}
		if (branch.value !== undefined || branch.children.size) throw conflict();
		branch.value = write(value);
	}
	function render(branch: Branch): string {
		if (branch.value !== undefined) return branch.value;
		const children = branch.children;
		if (!branch.array)
			return '{' + [...children].map(([key, item]) => JSON.stringify(key) + ':' + render(item)).join(',') + '}';
		const items: string[] = [];
		for (let i = 0; i < children.size; i++) {
			const item = children.get(i);
			if (!item) throw new ToolError('Array indexes must start at 0 with no gaps.');
			items.push(render(item));
		}
		return '[' + items.join(',') + ']';
	}
	return render(tree);
}

function query(root: JsonNode, path: string) {
	const parts = pathParts(path);
	let matches = [root];
	for (const part of parts) {
		const next: JsonNode[] = [];
		for (const node of matches) {
			if (node.kind === 'array') {
				if (part === null) {
					if (next.length + node.items.length > 1000) throw new ToolError('Query exceeds 1,000 matches. Use a more specific path.');
					next.push(...node.items);
				} else if (typeof part === 'number' && node.items[part]) next.push(node.items[part]!);
			} else if (node.kind === 'object' && typeof part === 'string') {
				const pair = node.pairs.find(([key]) => JSON.parse(key) === part);
				if (pair) next.push(pair[1]);
			}
		}
		if (!next.length) throw new ToolError('No matching values at this path.');
		matches = next;
	}
	return parts.includes(null) ? '[' + matches.map(write).join(',') + ']' : write(matches[0]!);
}

export function jsonAction(text: string, action: JsonAction, path = '$') {
	checkText(text);
	if (/\p{Cs}/u.test(text)) throw new ToolError('Use valid Unicode text.');
	if (action === 'escape') {
		const escaped = JSON.stringify(text);
		if (new Blob([escaped]).size > MAX_INPUT) throw new ToolError('Escaped text exceeds 1 MiB. Use a smaller input.');
		return escaped;
	}
	const root = jsonTree(text);
	if (action === 'unescape') {
		if (root.kind !== 'scalar' || !root.raw.startsWith('"')) throw new ToolError('Enter one double-quoted JSON string.');
		const result = JSON.parse(root.raw) as string;
		if (/\p{Cs}/u.test(result)) throw new ToolError('The string contains an unpaired Unicode surrogate.');
		return result;
	}
	if (action === 'expand') return expand(root);
	if (action === 'query') return query(root, path);
	const output = flatten(root);
	if (new Blob([output]).size > MAX_INPUT) throw new ToolError('The flattened paths exceed 1 MiB. Use a smaller document.');
	return output;
}
