import { describe, expect, it } from 'vitest';
import { combines, normalizeRecipe, runsOnPage, startParams, ToolRegistry, validateRecipe, type Checkpoint, type Executor, type PipelineStep, type Recipe } from '@tiffin/core';
import { runPipeline } from '@tiffin/core/pipeline';
import { tools, starterRecipes } from '../src/index';
import { mainRunners, runners, workerRunners } from '../src/runners';
import packs from '../src/ai/packs.json';
import { bytes, ctx, file } from './helpers';
import { run as zip } from '../src/archive/zip.run';
import { run as unzip } from '../src/archive/unzip.run';
import { run as encrypt } from '../src/security/encrypt.run';
import { run as decrypt } from '../src/security/decrypt.run';
import { run as checksum } from '../src/security/checksum.run';
import { run as convert } from '../src/data/convert.run';
import { run as clean } from '../src/data/csv-clean.run';
import { run as jsonFormat } from '../src/data/json-format.run';
import { withBrandKits } from '../src/lib/brand-kit';

const registry = new ToolRegistry(tools);

describe('catalog integrity', () => {
	it('has unique ids, a runner for every transform, and SEO copy for every tool', () => {
		expect(new Set(tools.map((t) => t.id)).size).toBe(tools.length);
		// Pages are named after titles (apps/web/src/lib/registry.ts): two tools mustn't share a page.
		const slug = (t: (typeof tools)[number]) => t.title.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
		expect(tools.map(slug).filter((s, i, all) => all.indexOf(s) !== i)).toEqual([]);
		for (const t of tools) {
			if (t.kind === 'transform') expect(runners[t.id], `runner for ${t.id}`).toBeTypeOf('function');
			expect(t.seo.answer.length, t.id).toBeGreaterThan(30);
			expect(t.seo.steps.length, t.id).toBeGreaterThan(0);
		}
		for (const id of Object.keys(runners)) expect(registry.get(id), `meta for ${id}`).toBeDefined();
		// The page and the tool worker each load only their own table, so neither carries the other's code.
		for (const t of tools) {
			const [own, other] = t.env === 'main' ? [mainRunners, workerRunners] : [workerRunners, mainRunners];
			if (t.mainWhen) {
				// One action of a worker tool that needs the page: a choice the tool offers, with a runner there.
				const { param, equals } = t.mainWhen;
				const spec = t.params.find((p) => p.id === param);
				expect(spec?.type === 'select' && spec.options.some((o) => o.value === equals), `${t.id}: ${param} can be ${equals}`).toBe(true);
				expect(other[t.id], `${t.id}'s runner on the page`).toBeTypeOf('function');
			} else expect(other[t.id], `${t.id} (env: ${t.env ?? 'worker'}) is in the other table`).toBeUndefined();
			if (t.kind === 'transform') expect(own[t.id], `${t.id}'s runner, for where it runs`).toBeTypeOf('function');
		}
		expect(tools.length).toBeGreaterThanOrEqual(30);
	});

	it('gives every page a title of its own that fits in search results', () => {
		const titles = tools.map((t) => t.seo.title ?? t.title);
		expect(titles.filter((title, i) => titles.findIndex((other) => other.toLowerCase() === title.toLowerCase()) !== i)).toEqual([]);
		expect(titles.filter((title) => title.length > 60)).toEqual([]);
	});

	it('steps name the main button of file tools by the title it shows', () => {
		for (const t of tools) {
			const { steps, ...rest } = t.seo;
			expect(steps.join(' '), t.id).not.toMatch(/press run\b/i);
			if (steps.some((s) => s.includes('{tool}'))) expect(t.kind, t.id).toBe('transform');
			// The page fills the title in the steps only.
			expect(JSON.stringify(rest), t.id).not.toContain('{tool}');
		}
	});

	it('catalogue shortcuts open a tab of an existing studio', () => {
		const aliases = tools.filter((t) => t.alias);
		expect(aliases.length).toBeGreaterThanOrEqual(8);
		for (const t of aliases) {
			const target = registry.require(t.alias!);
			expect(target.alias, t.id).toBeUndefined();
			expect(t.kind, t.id).toBe('studio');
			expect(t.ui, t.id).toBe(target.ui);
			expect(t.mode, t.id).toBeTruthy();
		}
	});

	it('every tool pack exists in the manifest', () => {
		// The grammar engine is served from the site, not the pack host (apps/web/src/lib/packs.ts).
		const ids = new Set([...packs.map((p) => p.id), 'engine-grammar']);
		for (const t of tools) for (const p of [...(t.packs ?? []), ...(t.morePacks ?? [])]) expect(ids.has(p), `${t.id} → ${p}`).toBe(true);
	});

	it('ships 21 valid starter recipes', () => {
		expect(starterRecipes).toHaveLength(21);
		expect(new Set(starterRecipes.map((r) => r.id)).size).toBe(starterRecipes.length);
		for (const r of starterRecipes) {
			const errors = validateRecipe(r, registry).filter((i) => i.level === 'error');
			expect(errors, r.id).toEqual([]);
			for (const s of r.steps) expect(s.v).toBe(registry.require(s.tool).version);
		}
	});

	it('keeps saved v1 podcast exports at the original gain and channel layout', () => {
		const params = { to: 'mp3', normalize: true, fadeIn: 0.5, fadeOut: 1.5, quality: 'high' };
		const saved: Recipe = { schema: 'recipe/1', name: 'Saved audio', steps: [{ tool: 'media.audio', v: 1, params }] };
		expect(validateRecipe(saved, registry)).toEqual([]);
		const step = normalizeRecipe(saved, registry).steps[0]!;
		expect(step).toMatchObject({ v: 2, params: { ...params, gain: 0, channels: 'keep' } });
		const podcast = starterRecipes.find((recipe) => recipe.id === 'podcast-ready-audio')!;
		expect(podcast.steps.at(-1)).toEqual({ tool: step.tool, v: step.v, params });
	});

	it('leaves saved compress, resize and signature steps as they were before minimum sizes, DPI and three signatures', () => {
		const steps: Recipe['steps'] = [
			{ tool: 'image.compress', v: 1, params: { mode: 'target', targetKB: 100 } },
			{ tool: 'image.resize', v: 2, params: { preset: 'custom', width: 800, height: 0 } },
			{ tool: 'image.signature', v: 2, params: { output: 'custom-form', minKB: 10, maxKB: 20 } }
		];
		const recipe: Recipe = { schema: 'recipe/1', name: 'Form', steps };
		expect(validateRecipe(recipe, registry)).toEqual([]);
		const [compress, resize, signature] = normalizeRecipe(recipe, registry).steps;
		// The photo keeps its width and height, which an earlier step may have set. On the tool's own page that's a choice.
		expect(compress!.params).toMatchObject({ targetKB: 100, minKB: 0, keepPixels: true });
		expect(startParams(registry.require('image.compress').params).keepPixels).toBe(false);
		expect(resize!.params).toMatchObject({ width: 800, printDpi: 0 });
		expect(signature!.params).toMatchObject({ output: 'custom-form', minKB: 10, maxKB: 20 });
		expect(combines(registry.require('image.signature'), signature!.params)).toBe(false);
	});

	it('preserves v1 crop sizing, resize presets and the original favicon files', () => {
		const steps: Recipe['steps'] = [
			{ tool: 'image.crop', v: 1, params: { width: 512, shape: 'circle' } },
			{ tool: 'image.resize', v: 1, params: { preset: 'thumb-320' } },
			{ tool: 'image.favicon', v: 1, params: { output: 'files' } }
		];
		const recipe: Recipe = { schema: 'recipe/1', name: 'Logo', steps };
		expect(validateRecipe(recipe, registry)).toEqual([]);
		expect(normalizeRecipe(recipe, registry).steps).toMatchObject([
			{ params: { width: 512, scaleMode: 'width', shape: 'circle' } },
			{ params: { preset: 'thumb-320', corners: 0, upscale: false } },
			{ params: { output: 'files', launchers: false } }
		]);
	});

	it('runs only the actions that need the page there', () => {
		const pages = registry.require('pdf.pages');
		expect(runsOnPage(pages, { operation: 'blank' })).toBe(true);
		expect(runsOnPage(pages, { operation: 'delete' })).toBe(false);
		expect(runsOnPage(registry.require('pdf.crop'), {})).toBe(true);
		expect(runsOnPage(registry.require('pdf.merge'), {})).toBe(false);
	});

	it('keeps original PDF and ZIP recipe options and opts out of new modes by default', () => {
		const saved: Recipe = { schema: 'recipe/1', name: 'Earlier settings', steps: [
			{ tool: 'pdf.pages', v: 1, params: { operation: 'reorder', pages: '3,1,2' } },
			{ tool: 'pdf.stamp', v: 1, params: { numbers: true, numberFormat: 'n-of-total', watermark: '' } },
			{ tool: 'pdf.to-images', v: 1, params: { dpi: '72', format: 'png', pages: '1-3' } },
			{ tool: 'pdf.to-text', v: 1, params: { format: 'md', pageBreaks: false } },
			{ tool: 'archive.unzip', v: 2, params: { skipHidden: false } }
		] };
		const steps = normalizeRecipe(saved, registry).steps;
		steps.forEach((step, i) => expect(step.params).toMatchObject(saved.steps[i]!.params));
		expect(steps[1]!.params).toMatchObject({ header: '', footer: '', start: 1 });
		expect(steps[2]!.params.mode).toBe('full');
		expect(steps[4]!.params.only).toBe('');
	});
});

describe('brand kit routing', () => {
	const logo = file('my-palette.png', 'image/png', 'artwork');
	const swatch = file('my-palette-palette.png', 'image/png', 'colours');
	const executor: Executor = {
		async run(tool, inputs, params) {
			if (tool.id === 'pdf.to-images') return [logo, logo];
			if (tool.id === 'image.palette') return params.keep ? [swatch, ...inputs] : [swatch];
			if (tool.id === 'image.favicon') return [file('icon.png', 'image/png', `${params.path}${await inputs[0]!.blob.text()}`)];
			return inputs;
		}
	};
	const run = async (steps: PipelineStep[], count = 1) => {
		const inputs = Array.from({ length: count }, () => ({ ...logo }));
		const result = await runPipeline(steps, inputs, { registry, executor: withBrandKits(steps, executor) });
		expect(result.errors).toEqual([]);
		return Promise.all(result.files.map(async (f) => [f.name, await f.blob.text()]));
	};

	it('uses the kept artwork in a customised stack and nests both links and files under the configured path', async () => {
		const steps: PipelineStep[] = [
			{ tool: 'image.resize' },
			{ tool: 'image.palette', params: { keep: true, export: 'png' } },
			{ tool: 'image.favicon', params: { output: 'files', path: 'assets/icons' } },
			{ tool: 'archive.zip' }
		];
		const expected = [
			['logo-1/my-palette-palette.png', 'colours'], ['logo-1/icon.png', '/assets/icons/logo-1/artwork'],
			['logo-2/my-palette-palette.png', 'colours'], ['logo-2/icon.png', '/assets/icons/logo-2/artwork']
		];
		expect(await run(steps, 2)).toEqual(expected);
		expect(await run(steps.slice(0, -1), 2)).toEqual(expected);
	});

	it('keeps separate site roots when a preceding step expands a single file', async () => {
		const steps: PipelineStep[] = [
			{ tool: 'pdf.to-images' },
			{ tool: 'image.palette', params: { keep: true } },
			{ tool: 'image.favicon', params: { output: 'files' } },
			{ tool: 'archive.zip' }
		];
		const result = await runPipeline(steps, [file('marks.pdf', 'application/pdf', 'marks')], {
			registry, executor: withBrandKits(steps, executor)
		});
		const icons = result.files.filter((f) => f.name.endsWith('/icon.png'));
		expect(icons.map((f) => f.name)).toEqual(['logo-1-1/icon.png', 'logo-1-2/icon.png']);
	});

	it('still has the palette when the icons are tried again', async () => {
		const steps: PipelineStep[] = [{ tool: 'image.palette', params: { keep: true } }, { tool: 'image.favicon' }];
		let failures = 1;
		const flaky = withBrandKits(steps, {
			run: (tool, ...job) => (tool.id === 'image.favicon' && failures-- > 0 ? Promise.reject(new Error('broken')) : executor.run(tool, ...job))
		});
		let from: Checkpoint | undefined;
		await runPipeline(steps, [logo], { registry, executor: flaky, events: { onCheckpoint: (c) => (from = c) } });
		const { files } = await runPipeline(steps, [logo], { registry, executor: flaky, from });
		expect(files.map(({ name }) => name)).toEqual([swatch.name, 'icon.png']);
	});

	it('does not hide a swatch-only input or change other follow-up steps', async () => {
		expect(await run([{ tool: 'image.palette' }, { tool: 'image.favicon' }])).toEqual([['icon.png', '/colours']]);
		expect(await run([{ tool: 'image.palette', params: { keep: true } }, { tool: 'image.resize' }])).toEqual([
			[swatch.name, 'colours'], [logo.name, 'artwork']
		]);
	});
});

describe('archive tools', () => {
	it('zips and unzips round-trip, de-duplicating names', async () => {
		const [archive] = await zip([file('a.txt', 'text/plain', 'alpha'), file('a.txt', 'text/plain', 'beta'), file('p.png', 'image/png', new Uint8Array([1, 2, 3]))], { name: 'out', level: 'auto' }, ctx());
		expect(archive!.name).toBe('out.zip');
		const files = await unzip([archive!], { skipHidden: true }, ctx());
		expect(files.map((f) => f.name).sort()).toEqual(['a (2).txt', 'a.txt', 'p.png']);
		expect(await files.find((f) => f.name === 'a (2).txt')!.blob.text()).toBe('beta');
		expect(files.find((f) => f.name === 'p.png')!.type).toBe('image/png');
	});
	it('rejects non-zip input clearly', async () => {
		await expect(unzip([file('x.zip', 'application/zip', 'nope')], {}, ctx())).rejects.toThrow(/Couldn't open/);
	});
});

describe('security tools', () => {
	it('encrypts with age and decrypts with the same passphrase', { timeout: 60_000 }, async () => {
		const [enc] = await encrypt([file('notes.txt', 'text/plain', 'top secret')], { passphrase: 'tiffin is tasty' }, ctx());
		expect(enc!.name).toBe('notes.txt.age');
		expect((await enc!.blob.slice(0, 21).text())).toBe('age-encryption.org/v1');
		await expect(decrypt([enc!], { passphrase: 'nope nope' }, ctx())).rejects.toThrow(/passphrase/);
		const [dec] = await decrypt([enc!], { passphrase: 'tiffin is tasty' }, ctx());
		expect(dec!.name).toBe('notes.txt');
		expect(dec!.type).toBe('text/plain');
		expect(await dec!.blob.text()).toBe('top secret');
		await expect(encrypt([file('a', 'text/plain', 'x')], { passphrase: 'short' }, ctx())).rejects.toThrow(/at least 8/);
	});

	it('computes checksums and compares them', async () => {
		const logs: string[] = [];
		const out = await checksum([file('abc.txt', 'text/plain', 'abc')], { algorithm: 'sha256', keep: true, expected: 'BA7816BF 8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD' }, ctx(logs));
		expect(out.map((f) => f.name)).toEqual(['abc.txt', 'abc.txt.sha256']);
		expect(await out[1]!.blob.text()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  abc.txt\n');
		expect(logs[0]).toMatch(/✓/);
		const md5 = await checksum([file('abc.txt', 'text/plain', 'abc')], { algorithm: 'md5', keep: false }, ctx());
		expect(await md5[0]!.blob.text()).toMatch(/^900150983cd24fb0d6963f7d28e17f72/);
	});
});

describe('data tools', () => {
	const csv = file('people.csv', 'text/csv', 'Full Name, Age ,City\n Ann ,30,Pune\n,,\nBo,41,Delhi\n Ann ,30,Pune\n');

	it('cleans CSV', async () => {
		const logs: string[] = [];
		const [out] = await clean([csv], { trim: true, dropEmpty: true, dedupe: true, headers: 'snake', drop: 'city' }, ctx(logs));
		expect(await out!.blob.text()).toBe('full_name,age\nAnn,30\nBo,41\n');
		expect(logs[0]).toMatch(/1 empty and 1 duplicate/);
	});

	it('warns only about mixed string and numeric fields in the exported JSON', async () => {
		const input = file('codes.csv', 'text/csv', 'id,zone,active\n0042,1,true\n42,,false\n');
		const logs: string[] = [];
		const [json] = await convert([input], { to: 'json', types: true }, ctx(logs));
		expect(JSON.parse(await json!.blob.text())).toEqual([
			{ id: '0042', zone: 1, active: true }, { id: 42, zone: null, active: false }
		]);
		expect(logs).toContain('Check before import: mixed strings and numbers in id.');
		const untyped: string[] = [];
		await convert([input], { to: 'json', types: false }, ctx(untyped));
		expect(untyped.join()).not.toContain('mixed strings');
	});

	it('converts CSV → JSON → YAML → CSV and to XLSX and back', async () => {
		const [json] = await convert([file('d.csv', 'text/csv', 'a,b\n1,x\n2,y\n')], { to: 'json', types: true }, ctx());
		expect(JSON.parse(await json!.blob.text())).toEqual([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
		const [yaml] = await convert([json!], { to: 'yaml' }, ctx());
		expect(await yaml!.blob.text()).toContain('- a: 1');
		const [back] = await convert([yaml!], { to: 'csv', safeCsv: true }, ctx());
		expect(await back!.blob.text()).toBe('a,b\n1,x\n2,y\n');
		const [xlsx] = await convert([json!], { to: 'xlsx' }, ctx());
		expect(xlsx!.name).toBe('d.xlsx');
		const [fromXlsx] = await convert([xlsx!], { to: 'json', types: true }, ctx());
		expect(JSON.parse(await fromXlsx!.blob.text())).toEqual([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
	});

	it('formats JSON and reports exact syntax errors', async () => {
		const logs: string[] = [];
		const [out] = await jsonFormat([file('x.json', 'application/json', '{"b":1,"a":[1,2]}')], { style: 'pretty', indent: '2', sortKeys: true }, ctx(logs));
		expect(await out!.blob.text()).toBe('{\n  "a": [\n    1,\n    2\n  ],\n  "b": 1\n}\n');
		expect(logs[0]).toContain(`→ ${out!.blob.size} B`);
		await expect(jsonFormat([file('bad.json', 'application/json', '{\n  "a": 1,\n}')], {}, ctx())).rejects.toThrow(/isn't valid JSON/);
	});

	it('keeps bytes readable', async () => {
		expect((await bytes(file('a', 'text/plain', 'hi'))).length).toBe(2);
	});
});
