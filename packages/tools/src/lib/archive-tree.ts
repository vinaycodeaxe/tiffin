/** The archive file tree and the "selected files" parameter, shared by the page and the extractor. */
import type { ArchiveEntry } from './archive';

export interface TreeNode {
	name: string;
	/** Full path; folders end with "/". */
	path: string;
	size: number;
	/** Number of files inside (1 for a file). */
	files: number;
	children?: TreeNode[];
}

/** Turn flat entry paths into a folder tree (folders first, then files, A–Z). */
export function buildTree(entries: ArchiveEntry[]): TreeNode {
	const root: TreeNode = { name: '', path: '', size: 0, files: 0, children: [] };
	for (const e of entries) {
		const parts = e.path.split('/').filter(Boolean);
		if (!parts.length) continue;
		let node = root;
		for (let i = 0; i < parts.length - 1; i++) {
			const path = `${parts.slice(0, i + 1).join('/')}/`;
			let next = node.children!.find((c) => c.children && c.path === path);
			if (!next) {
				next = { name: parts[i]!, path, size: 0, files: 0, children: [] };
				node.children!.push(next);
			}
			node = next;
		}
		node.children!.push({ name: parts[parts.length - 1]!, path: parts.join('/'), size: e.size, files: 1 });
	}
	const finish = (n: TreeNode): void => {
		if (!n.children) return;
		for (const c of n.children) finish(c);
		n.children.sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name, undefined, { numeric: true }));
		n.size = n.children.reduce((s, c) => s + c.size, 0);
		n.files = n.children.reduce((s, c) => s + c.files, 0);
	};
	finish(root);
	return root;
}

/** Every file path under a node. */
export function filesUnder(node: TreeNode): string[] {
	return node.children ? node.children.flatMap(filesUnder) : [node.path];
}

export interface Selection {
	name: string;
	paths: string[];
}

export function parseSelection(text: string): Selection | null {
	if (!text.trim()) return null;
	try {
		const v = JSON.parse(text) as { n?: unknown; p?: unknown };
		if (typeof v.n !== 'string' || !Array.isArray(v.p)) return null;
		return { name: v.n, paths: v.p.filter((p): p is string => typeof p === 'string') };
	} catch {
		return null;
	}
}

export function selectionParam(s: Selection | null): string {
	return s ? JSON.stringify({ n: s.name, p: s.paths }) : '';
}

