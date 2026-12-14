import { describe, expect, it } from 'vitest';
import { copyleftProblems, isCopyleft, pinned } from '../../licenses.config.js';

const heif = { name: 'heif', version: '1.0.0', license: 'LGPL-3.0' };
const speak = { name: 'speak', version: '2.0.0', license: 'GPL-3.0-or-later' };
const declare = (pkg: typeof heif, extra = {}) => ({
	name: pkg.name,
	in: `${pkg.name}@${pkg.version}`,
	license: pkg.license,
	source: `https://github.com/example/${pkg.name}/tree/v${pkg.version}`,
	...extra
});
const check = (o: Partial<Parameters<typeof copyleftProblems>[0]>) =>
	copyleftProblems({
		declarations: [],
		shipped: { packages: [], chunks: [] },
		vendored: [],
		packs: [],
		patched: {},
		exists: () => true,
		...o
	});

describe('copyleft components', () => {
	it('pass when each ships with a declared, pinned source', () => {
		expect(
			check({
				shipped: { packages: [heif], chunks: [] },
				vendored: [speak],
				declarations: [declare(heif), declare(speak)]
			})
		).toEqual([]);
	});

	it('need a declaration, whether bundled, vendored or a pack', () => {
		const problems = check({
			shipped: { packages: [heif], chunks: [] },
			vendored: [speak],
			packs: [{ id: 'office', license: 'MPL-2.0' }]
		});
		expect(problems).toHaveLength(3);
		expect(problems.join('\n')).toMatch(/heif@1\.0\.0.*speak@2\.0\.0.*pack office/s);
	});

	it('need sources pinned to a tag or commit', () => {
		expect(pinned('https://github.com/example/heif/tree/v1.0.0')).toBe(true);
		expect(pinned(`https://github.com/example/heif/tree/${'0a'.repeat(20)}`)).toBe(true);
		expect(pinned('https://github.com/example/heif')).toBe(false);
		expect(pinned('https://github.com/example/heif/tree/main/v1.0')).toBe(false);
		expect(pinned('http://example.com/heif-1.0.0.tar.gz')).toBe(false);
	});

	it('flag a declaration once another version ships', () => {
		const problems = check({
			shipped: { packages: [{ ...heif, version: '1.1.0' }], chunks: [] },
			declarations: [declare(heif)]
		});
		expect(problems.join('\n')).toMatch(/ships heif@1\.1\.0 instead/);
	});

	it('list our patches with their source', () => {
		const patched = { 'heif@1.0.0': 'patches/heif@1.0.0.patch' };
		const shipped = { packages: [heif], chunks: [] };
		expect(check({ shipped, patched, declarations: [declare(heif)] })).toHaveLength(1);
		expect(
			check({
				shipped,
				patched,
				declarations: [declare(heif, { patches: [patched['heif@1.0.0']] })]
			})
		).toEqual([]);
	});

	it('may point to repository files, which must exist and be servable', () => {
		const files = new Set(['tools/heif/build.sh', 'tools/heif/Dockerfile']);
		const run = (build: string) =>
			check({
				shipped: { packages: [heif], chunks: [] },
				exists: (file) => files.has(file),
				declarations: [declare(heif, { build })]
			});
		expect(run('tools/heif/build.sh')).toEqual([]);
		expect(run('tools/heif/gone.sh').join()).toMatch(/gone\.sh doesn't exist/);
		expect(run('tools/heif/Dockerfile').join()).toMatch(/can't serve/);
	});

	it('keep GPL code in worker chunks without Tiffin code, and LGPL code in its own chunks', () => {
		const chunk = { file: 'x.js', worker: true, app: false, packages: ['speak@2.0.0'] };
		const run = (c: typeof chunk) =>
			check({ shipped: { packages: [speak], chunks: [c] }, declarations: [declare(speak)] });
		expect(run(chunk)).toEqual([]);
		expect(run({ ...chunk, worker: false }).join()).toMatch(/run it in a worker/);
		expect(run({ ...chunk, app: true }).join()).toMatch(/chunk of its own/);
		expect(
			check({
				shipped: {
					packages: [heif],
					chunks: [{ ...chunk, worker: false, packages: ['heif@1.0.0'] }]
				},
				declarations: [declare(heif)]
			})
		).toEqual([]);
	});

	it('count a licence as copyleft only without a permissive choice', () => {
		expect(isCopyleft('LGPL-3.0-or-later')).toBe(true);
		expect(isCopyleft('MIT AND MPL-2.0')).toBe(true);
		expect(isCopyleft('(MIT OR GPL-3.0-only)')).toBe(false);
		expect(isCopyleft('MIT (OpenAI Whisper) / Apache-2.0 (ONNX conversion)')).toBe(false);
	});
});
