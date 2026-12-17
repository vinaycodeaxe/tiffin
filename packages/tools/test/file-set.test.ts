import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { findDuplicates, renamePlan, sameBytes, storageReport } from '../src/lib/file-set';
import { verifyZipCopies, writeZip } from '../src/lib/zip';
import * as checksum from '../src/security/checksum.run';
import { bytes, file } from './helpers';

const pick = (path: string, text: BlobPart = 'alpha') => ({ ...file(path.split('/').at(-1)!, '', text), path });
const original = { find: '', replacement: '', prefix: '', suffix: '', numbering: 'none' } as const;

describe('batch rename', () => {
	it('reserves existing suffixes, folds case and canonical Unicode, and reopens every renamed copy', async () => {
		const files = ['A/Café.txt', 'B/Cafe\u0301.txt', 'CAFÉ (2).txt', 'PHOTO.PNG', 'photo.png', '.env'].map((path, i) => pick(path, new Uint8Array(i).fill(i)));
		const plan = renamePlan(files, { ...original, prefix: 'new-' });
		expect(plan.map((p) => p.name)).toEqual(['new-Café.txt', 'new-Café (3).txt', 'new-CAFÉ (2).txt', 'new-PHOTO.PNG', 'new-photo (2).png', 'new-.env']);
		expect(plan.filter((e) => e.collision)).toHaveLength(2);
		const copies = files.map(({ blob, type }, i) => ({ blob, type, name: plan[i]!.name }));
		const out = await writeZip(copies, { level: 'store' });
		const { signal } = new AbortController();
		await verifyZipCopies(out, copies, signal, () => {});
		const read = unzipSync(new Uint8Array(await out.arrayBuffer()));
		for (const [i, source] of files.entries()) expect(read[plan[i]!.name]).toEqual(await bytes(source));
		expect(files[1]!.name).toBe('Cafe\u0301.txt');
		copies[1]!.blob = new Blob(['x']);
		await expect(verifyZipCopies(out, copies, signal, () => {})).rejects.toThrow(/did not match/);
	});

	it('uses literal replacements, keeps extensions, and makes flat portable names', () => {
		expect(renamePlan([pick('A.txt'), pick('con'), pick('A\\A.txt'), pick('...')], {
			...original, find: 'A', replacement: '$&?'
		}).map((e) => e.name)).toEqual(['$&_.txt', '_con', '$&_ (2).txt', 'file']);
		expect(renamePlan([pick('A.jpeg')], { ...original, numbering: 'replace', prefix: 'scan/' })[0]).toMatchObject({ name: 'scan_001.jpeg', adjusted: true });
		expect(renamePlan([pick('Straße'), pick('STRAẞE'), pick('STRASSE')], original).map((e) => e.name)).toEqual(['Straße', 'STRAẞE (2)', 'STRASSE (3)']);
		expect(renamePlan([pick('é'.repeat(128))], original)[0]?.tooLong).toBe(true);
	});
});

const files = [pick('set/A/test.txt'), pick('set/B/test.txt'), pick('set/C.BIN', 'bravo'), pick('set/empty', '')];

it('counts sizes once, groups by extension and rolls up nested folders without merging identical leaf names', () => {
	const report = storageReport(files);
	expect(report.total).toBe(15);
	expect(report.types).toEqual([
		{ name: '.txt', count: 2, bytes: 10 },
		{ name: '.bin', count: 1, bytes: 5 },
		{ name: 'No extension', count: 1, bytes: 0 }
	]);
	expect(report.folders).toEqual([
		{ name: 'set/', count: 4, bytes: 15 },
		{ name: 'set/A/', count: 1, bytes: 5 },
		{ name: 'set/B/', count: 1, bytes: 5 }
	]);
	expect(storageReport([pick('flat')]).folders[0]?.name).toBe('Folder unavailable');
});

describe('duplicate finder', () => {
	it('streams only matching sizes and distinguishes differences from identical and empty copies', async () => {
		const unique = pick('only', 'abc');
		const stream = vi.spyOn(unique.blob, 'stream');
		const otherEmpty = pick('blank', '');
		const result = await findDuplicates([...files, unique, otherEmpty], new AbortController().signal, () => {});
		expect(stream).not.toHaveBeenCalled();
		expect(result.groups).toEqual([[files[0], files[1]], [files[3], otherEmpty]]);
		expect(result.unmatched).toEqual([files[2]]);
		expect(result.uniqueSizes).toBe(1);
	});

	it('checks beyond the first block and splits a digest collision by actual bytes', async () => {
		const a = new Uint8Array(600_000);
		const b = a.slice();
		b[599_999] = 1;
		const candidates = [pick('a', a), pick('b', b), pick('b-2', b)];
		const digest = vi.spyOn(checksum, 'hashBlob').mockResolvedValue('same');
		try {
			const result = await findDuplicates(candidates, new AbortController().signal, () => {});
			expect(result.groups).toEqual([candidates.slice(1)]);
			expect(result.unmatched).toEqual([candidates[0]]);
		} finally {
			digest.mockRestore();
		}
	});

	it('never returns a match on cancellation or a failed read', async () => {
		const job = new AbortController();
		await expect(findDuplicates(files, job.signal, () => job.abort())).rejects.toMatchObject({ name: 'AbortError' });
		await expect(sameBytes(new Blob(), new Blob(), job.signal)).rejects.toMatchObject({ name: 'AbortError' });
		const unreadable = pick('denied');
		vi.spyOn(unreadable.blob, 'stream').mockImplementation(() => { throw new DOMException('Denied', 'NotReadableError'); });
		await expect(findDuplicates([...files, unreadable], new AbortController().signal, () => {})).rejects.toThrow(/incomplete.*denied/);
	});

	it('releases a reader even during a pending read and refuses a truncated stream', async () => {
		const job = new AbortController();
		const pending = pick('wait');
		const cancel = vi.fn();
		const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({ pull: () => job.abort(), cancel }, { highWaterMark: 0 });
		vi.spyOn(pending.blob, 'stream').mockReturnValue(stream);
		await expect(findDuplicates([files[0]!, pending], job.signal, () => {})).rejects.toMatchObject({ name: 'AbortError' });
		expect(cancel).toHaveBeenCalledOnce();
		expect(stream.locked).toBe(false);
		const short = pick('short');
		vi.spyOn(short.blob, 'stream').mockReturnValue(new Blob(['a']).stream());
		await expect(findDuplicates([files[0]!, short], new AbortController().signal, () => {})).rejects.toThrow(/not be read completely/);
	});
});
