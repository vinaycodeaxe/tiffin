import { phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { makeFile, throwIfAborted, tick } from '../lib/util';
import { hashBlob } from './checksum.run';
import { readUtf8 } from './private-text';

export const maxBackupFiles = 2000;
const maxManifest = 2 * 1024 * 1024;

export interface BackupFile {
	path: string;
	blob: Blob;
}

interface Entry {
	path: string;
	bytes: number;
	sha256: string;
}

type Status = 'Recorded' | 'Unchanged' | 'Changed' | 'Missing' | 'Extra' | 'Unreadable';
export interface BackupReport {
	outcome: 'created' | 'match' | 'different' | 'incomplete';
	rows: { path: string; status: Status }[];
	manifest?: TFile;
}

function checkPaths(entries: { path: string }[]) {
	if (!entries.length || entries.length > maxBackupFiles)
		throw new ToolError(phrase('Choose from 1 to {maxBackupFiles} files.', { maxBackupFiles }));
	const seen = new Set<string>();
	for (const { path } of entries) {
		if (typeof path !== 'string' || path.length > 1024 || /[\\:\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(path) ||
			path.split('/').some((p) => !p || p === '.' || p === '..'))
			throw new ToolError('Use plain relative file names, without URLs, absolute paths or parent folders.');
		const key = path.normalize('NFC').toLowerCase();
		if (seen.has(key)) throw new ToolError('Duplicate or ambiguous file names. Choose a folder to preserve subfolders, or use distinct names.');
		seen.add(key);
	}
}

/**
 * Drop exactly one selected root. Never infer missing subfolders from enumeration order. A dropped folder comes with a
 * `path` for each file, one from the folder picker with the path in the file itself.
 */
export function backupSelection(
	files: (Pick<TFile, 'name' | 'blob'> & { path?: string })[],
	folder = false
): BackupFile[] {
	let root: string | undefined;
	const chosen = files.map(({ name, blob, path }) => {
		if (!folder) {
			if (name.includes('/')) throw new ToolError('Choose files by name or use the folder picker.');
			return { path: name, blob };
		}
		if (path === name) throw new ToolError('Choose one folder at a time.');
		const relative = path ?? ('webkitRelativePath' in blob ? blob.webkitRelativePath : undefined);
		if (typeof relative !== 'string' || !relative.endsWith('/' + name))
			throw new ToolError('Missing folder paths. Choose individual files instead.');
		const [base, ...parts] = relative.split('/');
		root ??= base;
		if (!base || base !== root) throw new ToolError('Choose one folder at a time.');
		return { path: parts.join('/'), blob };
	});
	checkPaths(chosen);
	return chosen.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

export async function readManifest(blob: Blob): Promise<Entry[]> {
	const text = await readUtf8(blob, maxManifest);
	const invalid = new ToolError('Invalid or incomplete manifest. Choose a Tiffin SHA-256 file set.');
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw invalid;
	}
	if (!record(data) || Object.keys(data).length !== 3 || data.version !== 1 || data.algorithm !== 'SHA-256' ||
		!Array.isArray(data.files) || !data.files.length || data.files.length > maxBackupFiles) throw invalid;
	const entries = data.files.map((row: unknown): Entry => {
		if (!record(row) || Object.keys(row).length !== 3 || typeof row.path !== 'string' ||
			typeof row.bytes !== 'number' || !Number.isSafeInteger(row.bytes) || row.bytes < 0 ||
			typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) throw invalid;
		return { path: row.path, bytes: row.bytes, sha256: row.sha256 };
	});
	// JSON.parse keeps only the last occurrence of a repeated key. Reject such manifests.
	let keys = 0;
	for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (match[1]) keys++;
	if (keys !== 3 + 3 * entries.length) throw invalid;
	checkPaths(entries);
	return entries;
}

/** Only blobs explicitly supplied by the picker are opened. Manifest paths are inert comparison keys. */
export async function checkBackup(
	files: BackupFile[],
	manifest: Blob | null,
	signal: AbortSignal,
	progress: (index: number, fraction: number) => void
): Promise<BackupReport> {
	throwIfAborted(signal);
	checkPaths(files);
	const remaining = new Map((manifest ? await readManifest(manifest) : []).map((entry) => [entry.path, entry]));
	const rows: BackupReport['rows'] = [];
	const entries: Entry[] = [];
	let yielded = performance.now();
	for (const [index, { path, blob }] of files.entries()) {
		throwIfAborted(signal);
		const expected = remaining.get(path);
		remaining.delete(path);
		progress(index, 0);
		let sha256: string | undefined;
		try {
			sha256 = await hashBlob(blob, 'sha256', (p) => progress(index, p), signal);
		} catch {
			throwIfAborted(signal);
			rows.push({ path, status: uiLabel('Unreadable') });
		}
		if (sha256) {
			if (!manifest) {
				entries.push({ path, bytes: blob.size, sha256 });
				rows.push({ path, status: uiLabel('Recorded') });
			} else {
				const status = !expected ? uiLabel('Extra') : expected.bytes === blob.size && expected.sha256 === sha256 ? uiLabel('Unchanged') : 'Changed';
				rows.push({ path, status });
			}
		}
		if (performance.now() - yielded > 50) {
			await tick();
			yielded = performance.now();
		}
	}
	throwIfAborted(signal);
	for (const path of remaining.keys()) rows.push({ path, status: 'Missing' });
	if (rows.some((row) => row.status === 'Unreadable')) return { rows, outcome: 'incomplete' };
	if (manifest) return { rows, outcome: rows.length === files.length && rows.every((row) => row.status === 'Unchanged') ? 'match' : 'different' };
	if (entries.length !== files.length) throw new ToolError('Could not check every file. No manifest created.');
	const output = makeFile('backup-manifest.json', 'application/json', JSON.stringify({ version: 1, algorithm: 'SHA-256', files: entries }, null, 2) + '\n');
	await readManifest(output.blob);
	throwIfAborted(signal);
	return { rows, outcome: 'created', manifest: output };
}
