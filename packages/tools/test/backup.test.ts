import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { backupSelection, checkBackup, readManifest, type BackupFile } from '../src/security/backup';

const local = (path: string, text: string): BackupFile => ({ path, blob: new Blob([text]) });
const compare = (files: BackupFile[], manifest: Blob | null = null) => checkBackup(files, manifest, new AbortController().signal, () => {});

describe('backup file sets', () => {
	it('streams a set, reopens it and reports all differences including same-size changes', async () => {
		const original = [local('empty', ''), local('large', 'abc'.repeat(200_000)), local('edit', 'red'), local('old', 'gone')];
		const created = await compare(original);
		const manifest = created.manifest!.blob;
		expect((await readManifest(manifest)).map((entry) => entry.sha256)).toEqual(
			await Promise.all(original.map(async (f) => createHash('sha256').update(await f.blob.text()).digest('hex')))
		);
		expect((await compare([...original].reverse(), manifest)).outcome).toBe('match');
		const check = await compare([...original.slice(0, 2), local('edit', 'tan'), local('new', 'here')], manifest);
		expect(check.outcome).toBe('different');
		expect(check.rows.map((r) => r.status)).toEqual(['Unchanged', 'Unchanged', 'Changed', 'Extra', 'Missing']);
	});

	it('keeps nested paths independent of the chosen root and rejects ambiguous flat names', async () => {
		const folder = (base: string) => ['A', 'B'].map((dir) => ({
			name: 'same.txt', blob: new File([dir], 'same.txt', { type: 'text/plain' })
		})).map((file, i) => {
			Object.defineProperty(file.blob, 'webkitRelativePath', { value: `${base}/${i ? 'B' : 'A'}/same.txt` });
			return file;
		});
		const first = backupSelection(folder('set'), true);
		expect(first.map((e) => e.path)).toEqual(['A/same.txt', 'B/same.txt']);
		const { manifest } = await compare(first);
		expect((await compare(backupSelection(folder('recheck').reverse(), true), manifest!.blob)).outcome).toBe('match');
		expect(() => backupSelection(folder('set'))).toThrow(/Duplicate/);
		expect(() => backupSelection([{ name: 'x', blob: new Blob() }], true)).toThrow(/Missing/);
	});

	it('takes the paths of one dropped folder, without its name', () => {
		const entry = (path: string) => ({ name: path.split('/').at(-1)!, path, blob: new Blob([path]) });
		const paths = (...list: string[]) => backupSelection(list.map(entry), true).map((f) => f.path);
		expect(paths('set/b/same.txt', 'set/a.txt')).toEqual(['a.txt', 'b/same.txt']);
		expect(() => paths('set/a.txt', 'other/b.txt')).toThrow(/one folder/);
		expect(() => paths('set/a.txt', 'loose.txt')).toThrow(/one folder/);
	});

	it('refuses malformed, empty, repeated and non-relative manifest entries', async () => {
		const entry = { path: 'x', bytes: 0, sha256: '0'.repeat(64) };
		const encode = (files: unknown[]) => JSON.stringify({ version: 1, algorithm: 'SHA-256', files });
		for (const bad of ['{', encode([]), encode([entry, entry]), encode([{ ...entry, bytes: -1 }]), encode([{ ...entry, sha256: 'bad' }]),
			encode([entry]).replace('"path":', '"path":"old","path":'),
			...['../missing', '/absolute', 'https://example.invalid/data', 'a/./b', 'C:\\x'].map((path) => encode([{ ...entry, path }]))])
			await expect(compare([local('a', 'data')], new Blob([bad]))).rejects.toThrow();
		await expect(compare([])).rejects.toThrow();
	});

	it('never approves unreadable, truncated or cancelled reads, including a pending final read', async () => {
		const { manifest } = await compare([local('a', 'data')]);
		for (const bad of [
			new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('blocked')); } }),
			new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } })
		]) {
			const f = local('a', 'data');
			Object.defineProperty(f.blob, 'stream', { value: () => bad });
			expect(await compare([f], manifest!.blob)).toMatchObject({ outcome: 'incomplete', rows: [{ status: 'Unreadable' }] });
			expect((await compare([f])).manifest).toBeUndefined();
		}
		const job = new AbortController();
		const held = local('a', 'data');
		let released = false;
		Object.defineProperty(held.blob, 'stream', { value: () => new ReadableStream({
			pull() { job.abort(); },
			cancel() { released = true; }
		}) });
		await expect(checkBackup([held], manifest!.blob, job.signal, () => {})).rejects.toMatchObject({ name: 'AbortError' });
		expect(released).toBe(true);
	});
});
