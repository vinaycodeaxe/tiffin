import { describe, expect, it } from 'vitest';
import { ToolRegistry } from '../src/registry';
import { renderMessage } from '../src/message';
import { runPipeline, type Executor, type ItemState } from '../src/pipeline';
import type { TFile, ToolDefinition, ToolMeta } from '../src/types';

const seo = { answer: 'x', steps: [] };
const base: Pick<
	ToolDefinition,
	'version' | 'summary' | 'category' | 'keywords' | 'icon' | 'kind' | 'env' | 'params' | 'seo'
> = {
	version: 1,
	summary: '',
	category: 'image',
	keywords: [],
	icon: 'x',
	kind: 'transform',
	env: 'worker',
	params: [],
	seo
};

const tools: ToolMeta[] = [
	{ ...base, id: 'img.upper', title: 'Upper', accepts: ['text/plain'], produces: ['text/plain'], batch: 'map' },
	{ ...base, id: 'img.split', title: 'Split', accepts: ['text/plain'], produces: ['text/plain'], batch: 'map' },
	{ ...base, id: 'img.fail', title: 'Fail', accepts: ['text/plain'], produces: ['text/plain'], batch: 'map' },
	{ ...base, id: 'zip', title: 'Join', accepts: ['*/*'], produces: ['text/plain'], batch: 'reduce' },
	{
		...base,
		id: 'pdf.only',
		title: 'PDF only',
		accepts: ['application/pdf'],
		produces: ['application/pdf'],
		batch: 'reduce',
		minFiles: 1
	},
	{
		...base,
		id: 'img.upper-then-join',
		title: 'Upper, then join',
		accepts: ['text/plain'],
		produces: ['text/plain'],
		batch: 'map',
		params: [{ id: 'join', label: 'Join', type: 'boolean', default: false }],
		then: { when: 'join', tool: 'zip', minFiles: 2 }
	},
	{
		...base,
		id: 'img.one-or-all',
		title: 'One or all',
		accepts: ['text/plain'],
		produces: ['text/plain'],
		batch: 'map',
		params: [
			{
				id: 'output',
				label: 'Output',
				type: 'select',
				default: 'each',
				options: [
					{ value: 'each', label: 'Each' },
					{ value: 'all', label: 'All' }
				]
			}
		],
		combine: { when: 'output', equals: 'all' }
	}
];
const registry = new ToolRegistry(tools);

const txt = (name: string, text: string): TFile => ({
	name,
	type: 'text/plain',
	blob: new Blob([text], { type: 'text/plain' })
});
const read = (f: TFile) => f.blob.text();

function executor(log: string[] = []): Executor {
	return {
		async run(tool, files, _params, hooks) {
			log.push(`${tool.id}:${files.map((f) => f.name).join('+')}`);
			hooks.onProgress(0.5, 'half');
			if (hooks.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
			switch (tool.id) {
				case 'img.upper':
				case 'img.upper-then-join':
					return Promise.all(files.map(async (f) => txt(f.name, (await read(f)).toUpperCase())));
				case 'img.split': {
					const t = await read(files[0]!);
					return t.split(',').map((part, i) => txt(`${files[0]!.name}#${i}`, part));
				}
				case 'img.fail':
					if ((await read(files[0]!)).includes('bad')) throw new Error('broken file');
					return files;
				case 'zip':
					return [txt('joined.txt', (await Promise.all(files.map(read))).join('|'))];
				default:
					return files;
			}
		}
	};
}

describe('runPipeline', () => {
	it('runs map steps per item and reduce steps as barriers', async () => {
		const calls: string[] = [];
		const progress: number[] = [];
		const result = await runPipeline(
			[{ tool: 'img.upper' }, { tool: 'img.split' }, { tool: 'zip' }],
			[txt('a', 'x,y'), txt('b', 'z')],
			{
				registry,
				executor: executor(calls),
				concurrency: 1,
				events: { onProgress: (p) => progress.push(p) }
			}
		);
		expect(calls).toEqual([
			'img.upper:a',
			'img.split:a',
			'img.upper:b',
			'img.split:b',
			'zip:a#0+a#1+b#0'
		]);
		expect(result.files).toHaveLength(1);
		expect(await read(result.files[0]!)).toBe('X|Y|Z');
		expect(progress.at(-1)).toBe(1);
	});

	it('passes through files a step cannot accept, and says so', async () => {
		const pdf: TFile = { name: 'doc.pdf', type: 'application/pdf', blob: new Blob(['%PDF']) };
		const logs: string[] = [];
		const result = await runPipeline([{ tool: 'img.upper' }], [pdf, txt('a', 'hi'), pdf], {
			registry,
			executor: executor(),
			events: { onLog: (m) => logs.push(renderMessage(m)) }
		});
		expect(result.files.map((f) => f.name)).toEqual(['doc.pdf', 'a', 'doc.pdf']);
		expect(await read(result.files[1]!)).toBe('HI');
		expect(logs).toEqual(['Upper: 2 file(s) passed through unchanged']);
	});

	it('skips a reduce step with no matching files', async () => {
		const logs: string[] = [];
		const result = await runPipeline([{ tool: 'pdf.only' }], [txt('a', 'x')], {
			registry,
			executor: executor(),
			events: { onLog: (m) => logs.push(renderMessage(m)) }
		});
		expect(result.files.map((f) => f.name)).toEqual(['a']);
		expect(logs.some((l) => l.includes('skipped'))).toBe(true);
	});

	it('collects per-file errors and keeps going by default', async () => {
		const items: ItemState[] = [];
		const result = await runPipeline(
			[{ tool: 'img.fail' }, { tool: 'img.upper' }],
			[txt('good', 'ok'), txt('bad', 'bad'), txt('good2', 'fine')],
			{ registry, executor: executor(), events: { onItem: (s) => items.push(s) } }
		);
		expect(result.files.map((f) => f.name)).toEqual(['good', 'good2']);
		expect(result.errors).toEqual([{ step: 0, tool: 'img.fail', file: 'bad', message: 'broken file' }]);
		expect(items.filter((s) => s.status === 'error').map((s) => s.name)).toEqual(['bad']);
	});

	it("stops the run when a step says onError: 'stop'", async () => {
		await expect(
			runPipeline([{ tool: 'img.fail', onError: 'stop' }], [txt('bad', 'bad'), txt('ok', 'ok')], {
				registry,
				executor: executor(),
				concurrency: 1
			})
		).rejects.toThrow('broken file');
	});

	it('honours cancellation', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			runPipeline([{ tool: 'img.upper' }], [txt('a', 'x')], {
				registry,
				executor: executor(),
				signal: controller.signal
			})
		).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('reports byte totals', async () => {
		const result = await runPipeline([{ tool: 'zip' }], [txt('a', 'abc'), txt('b', 'de')], {
			registry,
			executor: executor()
		});
		expect(result.inputBytes).toBe(5);
		expect(result.outputBytes).toBe(6);
	});

	it('adds a ToolMeta.then follow-up while its param is on, as part of the same step', async () => {
		const calls: string[] = [];
		const steps: { index: number; phase: string; tool: string }[] = [];
		const events = { onStep: (index: number, phase: string, tool: ToolMeta) => steps.push({ index, phase, tool: tool.id }) };
		const joined = await runPipeline(
			[{ tool: 'img.upper-then-join', params: { join: true } }],
			[txt('a', 'x'), txt('b', 'y')],
			{ registry, executor: executor(calls), concurrency: 1, events }
		);
		expect(calls).toEqual(['img.upper-then-join:a', 'img.upper-then-join:b', 'zip:a+b']);
		expect(joined.files.map((f) => f.name)).toEqual(['joined.txt']);
		expect(await read(joined.files[0]!)).toBe('X|Y');
		expect(steps.filter((s) => s.phase === 'start')).toEqual([
			{ index: 0, phase: 'start', tool: 'img.upper-then-join' },
			{ index: 0, phase: 'start', tool: 'zip' }
		]);

		// Off: no follow-up. On with fewer files than its minFiles: skipped with a log line.
		const plain = await runPipeline([{ tool: 'img.upper-then-join' }], [txt('a', 'x'), txt('b', 'y')], {
			registry,
			executor: executor()
		});
		expect(plain.files.map((f) => f.name)).toEqual(['a', 'b']);
		const logs: string[] = [];
		const single = await runPipeline(
			[{ tool: 'img.upper-then-join', params: { join: true } }],
			[txt('a', 'x')],
			{ registry, executor: executor(), events: { onLog: (m) => logs.push(renderMessage(m)) } }
		);
		expect(single.files.map((f) => f.name)).toEqual(['a']);
		expect(logs.some((l) => /Join skipped: needs at least 2/.test(l))).toBe(true);
	});

	it('hands a per-file tool all its files at once while ToolMeta.combine says so', async () => {
		const files = [txt('a', 'x'), txt('b', 'y'), txt('c', 'z')];
		const run = async (params?: Record<string, string>) => {
			const calls: string[] = [];
			await runPipeline([{ tool: 'img.upper' }, { tool: 'img.one-or-all', params }], files, { registry, executor: executor(calls), concurrency: 1 });
			return calls.filter((c) => c.startsWith('img.one'));
		};
		expect(await run({ output: 'all' })).toEqual(['img.one-or-all:a+b+c']);
		expect(await run()).toEqual(['img.one-or-all:a', 'img.one-or-all:b', 'img.one-or-all:c']);
	});
});
