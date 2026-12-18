import { phrase, baseName, extOf, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
import { hashBlob } from '../security/checksum.run';
import { throwIfAborted, tick } from './util';

export interface SelectedFile extends TFile {
	/** Relative to the selection, including the picked folder; never a destination. */
	path: string;
}

export interface RenameOptions {
	prefix: string;
	suffix: string;
	find: string;
	replacement: string;
	numbering: 'none' | 'append' | 'replace';
}

function portableName(name: string): string {
	const clean = name.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '_').trim().replace(/[. ]+$/, '') || 'file';
	return /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(clean) ? `_${clean}` : clean;
}

// Reserve every requested name first: a generated "a (2)" must not displace an actual "a (2)".
export function renamePlan(files: readonly TFile[], options: RenameOptions) {
	const key = (s: string) => s.normalize('NFKC').toLowerCase().toUpperCase().normalize('NFC');
	const wanted = files.map((file, i) => {
		const leaf = file.name.split(/[\\/]/).at(-1)!;
		const stem = baseName(leaf);
		const replaced = options.find ? stem.split(options.find).join(options.replacement) : stem;
		const number = String(i + 1).padStart(Math.max(3, String(files.length).length), '0');
		const body = options.numbering === 'replace' ? number : options.numbering === 'append' ? `${replaced}-${number}` : replaced;
		const raw = options.prefix + (body || 'file') + options.suffix + leaf.slice(stem.length);
		const name = portableName(raw);
		return { name, adjusted: name !== raw || !body || leaf !== file.name };
	});
	const taken = new Set(wanted.map((e) => key(e.name)));
	const counts = new Map<string, number>();
	const encoder = new TextEncoder();
	return wanted.map(({ name, adjusted }) => {
		const k = key(name);
		let n = counts.get(k) ?? 0;
		if (n) {
			const stem = baseName(name);
			const ext = name.slice(stem.length);
			do {
				name = `${stem} (${++n})${ext}`;
			} while (taken.has(key(name)));
			taken.add(key(name));
		}
		counts.set(k, n || 1);
		return { name, adjusted, collision: n > 1, tooLong: encoder.encode(name).length > 255 };
	});
}

/** Compare fixed windows rather than assuming the two streams return equal-sized chunks. */
export async function sameBytes(a: Blob, b: Blob, signal: AbortSignal): Promise<boolean> {
	throwIfAborted(signal);
	if (a.size !== b.size) return false;
	const block = 512 * 1024;
	for (let i = 0; i < a.size; i += block) {
		const end = Math.min(i + block, a.size);
		const [x, y] = await Promise.all([a.slice(i, end).arrayBuffer(), b.slice(i, end).arrayBuffer()]);
		throwIfAborted(signal);
		if (x.byteLength !== end - i || y.byteLength !== end - i) throw new ToolError('A file could not be read completely.');
		const left = new Uint8Array(x);
		const right = new Uint8Array(y);
		for (let j = 0; j < left.length; j++) if (left[j] !== right[j]) return false;
	}
	return true;
}

export async function findDuplicates(files: SelectedFile[], signal: AbortSignal, progress: (message: UiMessage) => void) {
	throwIfAborted(signal);
	const sizes = new Map<number, number>();
	for (const { blob } of files) sizes.set(blob.size, (sizes.get(blob.size) ?? 0) + 1);
	const candidates = files.filter((f) => sizes.get(f.blob.size)! > 1);
	const buckets = new Map<string, SelectedFile[][]>();
	for (const [i, f] of candidates.entries()) {
		if (i % 25 === 0) await tick();
		throwIfAborted(signal);
		try {
			const label = phrase('Checking {index} of {count} size matches', { index: i + 1, count: candidates.length });
			progress(label);
			const digest = await hashBlob(f.blob, 'sha256', (p) => progress(phrase('{label} · {percent}%', { label, percent: Math.floor(100 * p) })), signal);
			const key = `${f.blob.size}:${digest}`;
			const groups = buckets.get(key) ?? [];
			let match: SelectedFile[] | undefined;
			for (const group of groups) {
				progress(phrase('Comparing bytes · {index} of {count}', { index: i + 1, count: candidates.length }));
				if (await sameBytes(group[0]!.blob, f.blob, signal)) {
					match = group;
					break;
				}
			}
			if (match) match.push(f);
			else groups.push([f]);
			buckets.set(key, groups);
		} catch (e) {
			throwIfAborted(signal);
			if (e instanceof ToolError || e instanceof TypeError) throw e;
			throw new ToolError(
				phrase('Comparison incomplete at “{path}”.', { path: f.path }),
				'Check that the files are readable and choose them again.'
			);
		}
	}
	throwIfAborted(signal);
	const checked = [...buckets.values()].flat();
	return {
		groups: checked.filter((g) => g.length > 1),
		unmatched: checked.filter((g) => g.length === 1).map((g) => g[0]!),
		uniqueSizes: files.length - candidates.length
	};
}

export interface FileTotal {
	name: string;
	count: number;
	bytes: number;
}

export function storageReport(files: SelectedFile[]) {
	const folders = new Map<string, FileTotal>();
	const types = new Map<string, FileTotal>();
	let total = 0;
	function add(map: Map<string, FileTotal>, name: string, size: number) {
		const row = map.get(name) ?? { name, count: 0, bytes: 0 };
		row.count++;
		row.bytes += size;
		map.set(name, row);
	}
	for (const { path, blob } of files) {
		total += blob.size;
		if (!Number.isSafeInteger(total)) throw new ToolError('This selection is too large to total exactly.');
		const ext = extOf(path.slice(path.lastIndexOf('/') + 1));
		add(types, ext ? `.${ext}` : uiLabel('No extension'), blob.size);
		if (!path.includes('/')) add(folders, uiLabel('Folder unavailable'), blob.size);
		for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
			add(folders, path.slice(0, i + 1), blob.size);
		}
	}
	return { total, folders: [...folders.values()], types: [...types.values()] };
}
