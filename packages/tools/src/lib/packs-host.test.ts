import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import manifest from '../ai/packs.json';
import { transcribe } from '../media/meta';
import { packFile, packFilesIn, packFolder, packListing } from './packs';

interface Pack {
	id: string;
	optional?: boolean;
	/** Its files come with the site, from an npm package. */
	vendor?: boolean;
	onPackHost?: string;
	files: { path: string; bytes: number; sha256: string }[];
}

const packs = manifest as Pack[];

describe('packs on the pack host', () => {
	it('live in a folder named after their content, so a changed model never replaces one the host caches', () => {
		const hosted = packs.filter((p) => p.onPackHost);
		expect(hosted.length).toBeGreaterThan(0);
		for (const p of hosted) {
			const hash = createHash('sha256').update(packListing(p.files)).digest('hex').slice(0, 8);
			expect(p.onPackHost, p.id).toMatch(new RegExp(`^models/[a-z0-9.-]+/${hash}/$`));
			for (const f of p.files) expect(f.sha256, `${p.id} ${f.path}`).toMatch(/^[0-9a-f]{64}$/);
		}
	});

	it('include every standard model, so the site serves none of them when there is a pack host', () => {
		const onSite = packs.filter(
			(p) => !p.optional && !p.onPackHost && p.files.some((f) => f.path.startsWith('/models/'))
		);
		expect(onSite.map((p) => p.id)).toEqual([]);
	});

	it('have the size and checksum of every file, or nobody would notice that one was never uploaded', () => {
		for (const p of packs)
			for (const f of p.vendor ? [] : p.files) {
				expect(f.bytes, f.path).toBeGreaterThan(0);
				expect(f.sha256, f.path).toMatch(/^[0-9a-f]{64}$/);
			}
	});

	it('include every model that a setting offers', () => {
		const model = transcribe.params.find((p) => p.id === 'model')!;
		for (const { value } of model.type === 'select' ? model.options : []) expect(packFilesIn(`/models/onnx-community/whisper-${value}/`), value).toHaveLength(7);
	});

	it('keep their files together under their own folder', () => {
		expect(packFolder(['/models/u2netp.onnx'])).toBe('/models/');
		expect(packFolder(['/models/org/m/config.json', '/models/org/m/onnx/a.onnx'])).toBe('/models/org/m/');
		expect(packFolder(['/models/a/x.bin', '/models/b/y.bin'])).toBe('/models/');
	});
});
