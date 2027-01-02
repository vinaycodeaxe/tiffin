import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { expect, it } from 'vitest';
import { categoryIcons, popularTools, toolGroups } from './categories';
import { ENGINE_BYTES } from './engine-bytes';
import { example } from './home/example';
import { categoryLinks, popularLinks } from './nav';
import { recipeIcon, recipeIconChoices } from './recipes/icons';
import {
	CATEGORIES,
	categoryGroups,
	categoryPath,
	categoryTools,
	recipeCard,
	registry,
	sharedDownload,
	starterRecipes,
	toolBySlug,
	toolCard
} from './registry';
import { icons } from './ui/icons';

/** Icons named in the code: icon="lock", icon: 'lock' and icon={open ? 'lock-open' : 'lock'}. */
function namedIcons(): string[] {
	return readdirSync('src', { recursive: true, encoding: 'utf8' })
		.filter((file) => /(?<!\.test)\.(svelte|ts)$/.test(file))
		.flatMap((file) => [
			...readFileSync(join('src', file), 'utf8').matchAll(
				/(?:<Icon\s[^>]*?\bname=|\bicon[:=]\s*)("[\w-]+"|'[\w-]+'|\{[^}]*\})/g
			)
		])
		.flatMap(([, value]) => [...value!.matchAll(/(?:^|[?:]\s*)["']([\w-]+)["']/g)])
		.map(([, name]) => name!);
}

it('gives every tool an icon that nothing else in its category uses', () => {
	const clashes = CATEGORIES.flatMap(({ id }) => {
		const users = Map.groupBy(registry.byCategory(id), (tool) => tool.icon);
		return [...users]
			.filter(([, tools]) => tools.length > 1)
			.map(([icon, tools]) => `${id}: ${icon} (${tools.map((t) => t.id).join(', ')})`);
	});
	expect(clashes, 'pick another icon for one of these').toEqual([]);

	const used = [
		...Object.values(categoryIcons),
		...registry.all().map((tool) => tool.icon),
		...starterRecipes.map((recipe) => recipeCard(recipe).icon),
		...recipeIconChoices.map(({ emoji }) => recipeIcon(emoji)),
		...namedIcons()
	];
	expect(
		[...new Set(used)].filter((icon) => !icons.has(icon)),
		'add these to ui/icons.ts'
	).toEqual([]);
	const choices = recipeIconChoices.map(({ emoji }) => recipeIcon(emoji));
	expect(new Set(choices).size).toBe(choices.length);
});

it('starts each category with popular tools of its own, and lists every tool once', () => {
	for (const { id } of CATEGORIES) {
		expect(new Set(popularTools[id]).size, id).toBe(6);
		for (const tool of popularTools[id]) expect(registry.get(tool)?.category, tool).toBe(id);
		const listed = categoryTools(id).map((tool) => tool.id);
		expect(listed.slice(0, 6), id).toEqual(popularTools[id]);
		expect(listed.toSorted(), id).toEqual(
			registry
				.byCategory(id)
				.map((tool) => tool.id)
				.toSorted()
		);
	}
});

it('puts every tool of a large category into one group', () => {
	for (const { id } of CATEGORIES) {
		const groups = toolGroups[id];
		if (!groups) continue;
		const own = registry.byCategory(id).map((tool) => tool.id);
		expect(
			groups.flatMap(({ tools }) => tools).toSorted(),
			`add each tool to one group of ${id} in categories.ts`
		).toEqual(own.toSorted());
		expect(new Set([...groups.map((group) => group.id), 'more']).size).toBe(groups.length + 1);
	}
});

it('lists a tool that has no group yet at the end', () => {
	const [first] = toolGroups.pdf!;
	const tool = first!.tools.pop()!;
	try {
		expect(categoryGroups('pdf').at(-1)).toMatchObject({ title: 'More', tools: [{ id: tool }] });
	} finally {
		first!.tools.push(tool);
	}
	expect(categoryGroups('office')).toEqual([]);
});

it("keeps the footer's written-out links in step with the catalogue", () => {
	expect(categoryLinks).toEqual(
		CATEGORIES.map(({ id, title }) => ({ title, path: categoryPath(id) }))
	);
	// A category's address must never hide a tool's.
	for (const { path } of categoryLinks)
		expect(toolBySlug(path.slice('/tools/'.length)), path).toBeUndefined();
	for (const { title, path } of popularLinks)
		expect(toolBySlug(path.slice('/tools/'.length))?.title, path).toBe(title);
});

it('labels a card only when its tool is an exception, with the real download size', () => {
	for (const tool of registry.all()) {
		const { download, chrome } = toolCard(tool);
		if (!tool.packs?.length) expect(download, tool.id).toBeUndefined();
		if (download) expect(download, tool.id).toBeGreaterThan(5_000_000);
		expect(!!chrome, tool.id).toBe(!!tool.needs?.includes('chrome-ai'));
	}
	// The small speech model is enough for some languages, but not for others.
	const card = toolCard(registry.require('media.transcribe'));
	expect([card.downloadsMore, card.download! / 2 ** 20]).toEqual([true, expect.closeTo(47, 0)]);
	expect(toolCard(registry.require('image.remove-bg')).downloadsMore).toBeUndefined();
	// The Office converters share one engine, so their pages can say it once.
	const shared = CATEGORIES.filter(({ id }) => sharedDownload(categoryTools(id).map(toolCard)));
	expect(shared.map(({ id }) => id)).toEqual(['office']);
});

it("quotes the engines' and the example's real sizes", () => {
	const web = createRequire(import.meta.url);
	const tools = createRequire(new URL('../../../../packages/tools/package.json', import.meta.url));
	const folder = (name: string, from = tools) => join(from.resolve(`${name}/package.json`), '..');
	/** About what the site's host sends. */
	const sent = (file: string | URL) =>
		brotliCompressSync(readFileSync(file), {
			params: { [constants.BROTLI_PARAM_QUALITY]: 4 }
		}).length;
	const ort = join(tools.resolve('onnxruntime-web/wasm'), '..');
	const onnx = ['mjs', 'wasm'].map((ext) => sent(join(ort, `ort-wasm-simd-threaded.${ext}`)));
	const tesseract = folder('tesseract.js');
	const core = folder('tesseract.js-core', createRequire(join(tesseract, 'package.json')));
	const ocr = [
		sent(join(tesseract, 'dist/worker.min.js')),
		sent(join(core, 'tesseract-core-simd-lstm.wasm.js')),
		statSync(join(folder('@tesseract.js-data/eng', web), '4.0.0_best_int/eng.traineddata.gz')).size
	];
	const harper = new URL(
		'../../../../packages/tools/node_modules/harper.js/dist/harper_wasm_slim_bg.wasm',
		import.meta.url
	);
	const yara = new URL(
		'../../../../packages/tools/node_modules/@virustotal/yara-x/pkg/yara_x_js_bg.wasm',
		import.meta.url
	);
	for (const [quoted, parts] of [
		[ENGINE_BYTES.onnx, onnx],
		[ENGINE_BYTES.tesseract, ocr],
		[ENGINE_BYTES.harper, [sent(harper)]],
		[ENGINE_BYTES.yara, [sent(yara)]]
	] as const) {
		const bytes = parts.reduce((n, size) => n + size, 0);
		expect(Math.abs(quoted / bytes - 1), `${quoted} for ${bytes}`).toBeLessThan(0.1);
	}

	const { before, after, percent } = example;
	expect(statSync(new URL('./home/sunset-after.jpg', import.meta.url)).size).toBe(after);
	expect(Math.round((1 - after / before) * 100)).toBe(percent);
	// Compressing the engines takes a while on a busy machine.
}, 60_000);
