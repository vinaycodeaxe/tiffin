import { describe, expect, it, vi } from 'vitest';
import { ToolRegistry } from '../src/registry';
import { renderMessage } from '../src/message';
import { runPipeline, type Checkpoint, type Executor, type ItemState, type JobHooks, type PipelineStep, type StepProgress } from '../src/pipeline';
import { ToolError, type TFile, type ToolDefinition, type ToolMeta } from '../src/types';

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
	},
	{
		...base,
		id: 'img.locked',
		title: 'Locked',
		accepts: ['text/plain'],
		produces: ['text/plain'],
		batch: 'map',
		params: [{ id: 'password', label: 'Password', type: 'text', default: '', secret: true }]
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
					if ((await read(files[0]!)).includes('bad')) throw new ToolError('broken file');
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
				events: { onProgress: (p) => progress.push(p.fraction) }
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
		const warnings: string[] = [];
		const result = await runPipeline([{ tool: 'img.upper' }], [pdf, txt('a', 'hi'), pdf], {
			registry,
			executor: executor(),
			events: { onWarning: (id, m) => (warnings[id] = renderMessage(m)) }
		});
		expect(result.files.map((f) => f.name)).toEqual(['doc.pdf', 'a', 'doc.pdf']);
		expect(await read(result.files[1]!)).toBe('HI');
		expect(warnings).toEqual(['Upper: 2 file(s) passed through unchanged']);
	});

	it('skips a reduce step with no matching files', async () => {
		const warnings: string[] = [];
		const result = await runPipeline([{ tool: 'pdf.only' }], [txt('a', 'x')], {
			registry,
			executor: executor(),
			events: { onWarning: (id, m) => (warnings[id] = renderMessage(m)) }
		});
		expect(result.files.map((f) => f.name)).toEqual(['a']);
		expect(warnings).toEqual(['PDF only skipped: needs at least 1 matching file(s)']);
	});

	it('collects per-file errors and keeps going by default', async () => {
		const items: ItemState[] = [];
		const result = await runPipeline(
			[{ tool: 'img.fail' }, { tool: 'img.upper' }],
			[txt('good', 'ok'), txt('bad', 'bad'), txt('good2', 'fine')],
			{ registry, executor: executor(), events: { onItem: (s) => items.push(s) } }
		);
		expect(result.files.map((f) => f.name)).toEqual(['good', 'good2']);
		expect(result.errors).toEqual([{ step: 0, tool: 'img.fail', file: 'bad', item: 1, message: 'broken file' }]);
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

	it('says which step is really running, and how far that one is', async () => {
		const seen: string[] = [];
		const steps = [{ tool: 'img.upper' }, { tool: 'pdf.only' }, { tool: 'img.split' }, { tool: 'zip' }];
		const events = {
			onStep: (i: number, phase: string) => seen.push(`${i} ${phase}`),
			onProgress: ({ step, fraction }: StepProgress) => seen.push(`${step} ${fraction}`)
		};
		await runPipeline(steps, [txt('a', 'x,y')], { registry, executor: executor(), events });
		expect(seen.filter((line, i) => line !== seen[i - 1])).toEqual([
			...['0 start', '0 0', '0 0.5', '0 1', '0 done'],
			'1 skipped',
			...['2 start', '2 0', '2 0.5', '2 1', '2 done'],
			...['3 start', '3 0', '3 0.5', '3 1', '3 done']
		]);
	});

	it('starts a step with its first file and ends it with its last one', async () => {
		const seen: string[] = [];
		const events = { onStep: (i: number, phase: string) => seen.push(`${i} ${phase}`) };
		const files = [txt('a', 'x'), txt('b', 'y'), txt('c', 'z')];
		await runPipeline([{ tool: 'img.upper' }, { tool: 'img.split' }], files, { registry, executor: executor(), events, concurrency: 1 });
		expect(seen).toEqual(['0 start', '1 start', '0 done', '1 done']);
	});

	it('counts the time each step takes once it is known, and big files for more', async () => {
		vi.useFakeTimers({ toFake: ['performance'] });
		const slow: Executor = {
			run: async (tool, files) => {
				vi.advanceTimersByTime((tool.id === 'img.upper' ? 9 : 1) * files[0]!.blob.size);
				return files;
			}
		};
		const seen: number[] = [];
		await runPipeline([{ tool: 'img.upper' }, { tool: 'img.split' }], [txt('small', 'x'), txt('big', 'x'.repeat(98))], {
			registry,
			executor: slow,
			concurrency: 1,
			events: { onProgress: ({ together }) => seen.push(Math.round(together * 10) / 10) }
		});
		vi.useRealTimers();
		// The small file is next to nothing. Of the big one, the first step is nine tenths.
		expect(seen.filter((share, i) => share !== seen[i - 1])).toEqual([0, 0.1, 0.9, 1]);
	});

	it('keeps ticks out of the notes, and downloads out of the progress', async () => {
		const [notes, seen]: [string[], string[]] = [[], []];
		const loading: Executor = {
			async run(_tool, files, _params, { onProgress, onLog, onShow }) {
				onProgress(0.25, '1 of 4 MB', 'prepare');
				onProgress(0.5, 'Listening');
				onShow?.({ kind: 'words', lines: [{ at: 1, text: 'Hello' }] });
				onLog('12 words');
				return files;
			}
		};
		const said: string[] = [];
		for (const tool of ['img.upper', 'zip'])
			await runPipeline([{ tool }], [txt('a', 'x')], {
				registry,
				executor: loading,
				events: {
					onLog: (m) => notes.push(renderMessage(m)),
					onShow: (look) => said.push(look.kind === 'words' ? look.lines[0]!.text : ''),
					onProgress: ({ fraction, message, prepare }) => message && seen.push(`${renderMessage(message)}: ${prepare ?? '-'} ${fraction}`)
				}
			});
		expect(notes).toEqual(['12 words', '12 words']);
		expect(said).toEqual(['Hello', 'Hello']);
		expect(seen).toEqual(['1 of 4 MB: 0.25 0', 'Listening: - 0.5', '1 of 4 MB: 0.25 0', 'Listening: - 0.5']);
	});

	it('shows a download only while no other file is worked on', async () => {
		const jobs: { hooks: JobHooks; done: () => void }[] = [];
		const waiting: Executor = { run: (_tool, files, _params, hooks) => new Promise((resolve) => jobs.push({ hooks, done: () => resolve(files) })) };
		const seen: (number | undefined)[] = [];
		const run = runPipeline([{ tool: 'img.upper' }], [txt('a', 'x'), txt('b', 'y')], {
			registry,
			executor: waiting,
			events: { onProgress: ({ message, prepare }) => message && seen.push(prepare) }
		});
		await vi.waitFor(() => expect(jobs).toHaveLength(2));
		const [a, b] = jobs.map((job) => job.hooks.onProgress);
		// The other one waits for its turn, as only one heavy job runs at a time.
		jobs[0]!.hooks.onStart?.();
		a!(0.1, 'loading', 'prepare');
		jobs[1]!.hooks.onStart?.();
		a!(0.15, 'loading', 'prepare');
		b!(0.2, 'loading', 'prepare');
		b!(0.1, 'working');
		a!(0.3, 'loading', 'prepare');
		jobs.forEach((job) => job.done());
		await run;
		expect(seen).toEqual([0.1, 0.2, undefined]);
	});

	it('tells people what a technical error means, with its text apart', async () => {
		const broken = (error: unknown): Executor => ({ run: () => Promise.reject(error) });
		const outcome = async (error: unknown) => {
			const { errors } = await runPipeline([{ tool: 'img.upper' }], [txt('a', 'x')], { registry, executor: broken(error) });
			return [renderMessage(errors[0]!.message), errors[0]!.technical];
		};
		expect(await outcome(new ToolError('This photo is damaged.', 'Try another one.'))).toEqual(['This photo is damaged. Try another one.', undefined]);
		expect(await outcome(new ToolError('Converting failed.', undefined, { cause: new TypeError('x is undefined') }))).toEqual(['Converting failed.', 'TypeError: x is undefined']);
		expect(await outcome(new TypeError('x is undefined'))).toEqual(['Something went wrong.', 'TypeError: x is undefined']);
		expect((await outcome(new RangeError('Array buffer allocation failed')))[0]).toContain('ran out of memory');
		expect((await outcome(new DOMException('gone', 'NotReadableError')))[0]).toContain('can’t be read any more');
		expect((await outcome(new DOMException('full', 'QuotaExceededError')))[0]).toContain('enough free space');
	});
});

describe('going on from finished work', () => {
	/** Runs until `stopAt` starts, then stops, and hands back what was kept. */
	async function until(stopAt: string, steps: { tool: string }[], files: TFile[]) {
		const [kept, calls]: [Checkpoint[], string[]] = [[], []];
		const controller = new AbortController();
		const inner = executor(calls);
		await expect(
			runPipeline(steps, files, {
				registry,
				concurrency: 1,
				signal: controller.signal,
				executor: {
					run(tool, inputs, params, hooks) {
						if (`${tool.id}:${inputs[0]!.name}` === stopAt) controller.abort();
						return inner.run(tool, inputs, params, hooks);
					}
				},
				events: { onCheckpoint: (c) => kept.push(c) }
			})
		).rejects.toMatchObject({ name: 'AbortError' });
		return kept.at(-1);
	}

	it('runs only what is left, with other settings for that', async () => {
		const steps = [{ tool: 'img.upper' }, { tool: 'img.split' }, { tool: 'img.one-or-all' }];
		const files = [txt('a', 'x,y')];
		const from = await until('img.one-or-all:a#0', steps, files);
		expect(from).toMatchObject({ finished: 2, settled: 2 });
		const [calls, begun]: [string[], number[]] = [[], []];
		const result = await runPipeline([...steps.slice(0, 2), { tool: 'img.one-or-all', params: { output: 'all' } }], files, {
			registry,
			executor: executor(calls),
			from,
			events: { onStep: (i, phase) => phase === 'start' && begun.push(i) }
		});
		expect(calls).toEqual(['img.one-or-all:a#0+a#1']);
		expect(begun).toEqual([2]);
		expect(await Promise.all(result.files.map(read))).toEqual(['X', 'Y']);
		expect(result.inputBytes).toBe(3);
	});

	it('keeps the files of a batch that are through, and the errors of the others', async () => {
		const steps = [{ tool: 'img.fail' }, { tool: 'img.upper' }, { tool: 'zip' }];
		const files = [txt('a', 'one'), txt('b', 'bad'), txt('c', 'three'), txt('d', 'four')];
		const from = await until('img.fail:d', steps, files);
		expect(from).toMatchObject({ finished: 0, settled: 2 });
		expect(from!.made.map((made) => made?.length)).toEqual([1, 0, 1, undefined]);
		const calls: string[] = [];
		const items: ItemState[] = [];
		const result = await runPipeline(steps, files, { registry, executor: executor(calls), from, events: { onItem: (s) => items.push(s) } });
		expect(calls).toEqual(['img.fail:d', 'img.upper:d', 'zip:a+c+d']);
		expect(await read(result.files[0]!)).toBe('ONE|THREE|FOUR');
		expect(result.errors.map((e) => e.file)).toEqual(['b']);
		expect(items.slice(0, 3).map((s) => s.status)).toEqual(['done', 'error', 'done']);
	});

	it('still knows which files failed or were let through, also under a new name', async () => {
		const pdf: TFile = { name: 'c.pdf', type: 'application/pdf', blob: new Blob(['%PDF']) };
		const steps = [{ tool: 'img.split' }, { tool: 'img.fail' }];
		const files = [txt('a', 'one'), txt('b', 'bad'), pdf, txt('d', 'four'), pdf];
		const from = await until('img.split:d', steps, files);
		const items: ItemState[] = [];
		const warnings: string[] = [];
		await runPipeline(steps, files, {
			registry,
			executor: executor(),
			from,
			events: { onItem: (s) => items.push(s), onWarning: (id, m) => (warnings[id] = renderMessage(m)) }
		});
		expect(items.slice(0, 3)).toMatchObject([{ status: 'done' }, { name: 'b', status: 'error', error: 'broken file' }, { status: 'done' }]);
		expect(warnings).toEqual(['Split: 2 file(s) passed through unchanged', 'Fail: 2 file(s) passed through unchanged']);
	});

	it('keeps nothing of a batch in which every file failed, so that all are tried again', async () => {
		const onCheckpoint = vi.fn();
		await runPipeline([{ tool: 'img.fail' }], [txt('a', 'bad'), txt('b', 'bad')], { registry, executor: executor(), events: { onCheckpoint } });
		expect(onCheckpoint).not.toHaveBeenCalled();
	});

	it('keeps what was converted when combining it fails', async () => {
		const steps = [{ tool: 'img.upper-then-join', params: { join: true } }];
		const from = await until('zip:a', steps, [txt('a', 'x'), txt('b', 'y')]);
		expect(from).toMatchObject({ finished: 0, settled: 1 });
		const calls: string[] = [];
		const phases: string[] = [];
		const events = { onStep: (_: number, phase: string) => phases.push(phase) };
		const result = await runPipeline(steps, [], { registry, executor: executor(calls), from, events });
		expect(calls).toEqual(['zip:a+b']);
		expect(phases).toEqual(['start', 'done']);
		expect(result.files.map((f) => f.name)).toEqual(['joined.txt']);
	});

	it('gives a job back how far it was, with the same file and settings', async () => {
		/** Every job keeps the name of its file, and says what it got. The run is stopped in the middle of one of them. */
		async function run(steps: PipelineStep[], files: TFile[], stopAt = '', from?: Checkpoint) {
			const [jobs, kept]: [string[], Checkpoint[]] = [[], []];
			const controller = new AbortController();
			const inner = executor();
			await runPipeline(steps, files, {
				registry,
				concurrency: 1,
				signal: controller.signal,
				from,
				executor: {
					run(tool, inputs, params, hooks) {
						const name = inputs.map((file) => file.name).join('+');
						jobs.push(`${tool.id} ${name}${hooks.kept ? ` from ${hooks.kept as string}` : ''}${hooks.onKeep ? '' : ', keeps nothing'}`);
						hooks.onKeep?.(`half of ${name}`);
						if (`${tool.id} ${name}` === stopAt) controller.abort();
						return inner.run(tool, inputs, params, hooks);
					}
				},
				events: { onCheckpoint: (c) => kept.push(c) }
			}).catch((error: Error) => jobs.push(error.name));
			// Everything but the files survives a refresh as text.
			const { files: now = [], made = [], ...rest } = kept.at(-1) ?? {};
			return { jobs, from: { ...(JSON.parse(JSON.stringify(rest)) as Checkpoint), files: now, made } };
		}
		const [a, b, c] = [txt('a', '1'), txt('b', '2'), txt('c', '3')];
		const two = [{ tool: 'img.upper' }, { tool: 'img.one-or-all', params: { output: 'each' } }];
		const second = await run(two, [a], 'img.one-or-all a');
		expect((await run(two, [], '', second.from)).jobs).toEqual(['img.one-or-all a from half of a']);
		expect((await run([two[0]!, { tool: 'img.one-or-all', params: { output: 'all' } }], [], '', second.from)).jobs).toEqual(['img.one-or-all a']);

		const batch = await run(two, [a, b, c], 'img.upper b');
		expect(batch.jobs).toEqual(['img.upper a', 'img.one-or-all a, keeps nothing', 'img.upper b', 'AbortError']);
		expect((await run(two, [], '', batch.from)).jobs).toEqual([
			'img.upper b from half of b',
			'img.one-or-all b, keeps nothing',
			'img.upper c',
			'img.one-or-all c, keeps nothing'
		]);
		expect((await run([{ tool: 'zip' }], [], '', (await run([{ tool: 'zip' }], [a, b], 'zip a+b')).from)).jobs).toEqual(['zip a+b from half of a+b']);
		expect((await run([{ tool: 'img.locked', params: { password: 'x' } }], [a])).jobs).toEqual(['img.locked a, keeps nothing']);
	});

	it('ends with the step that failed, and what came before it is kept', async () => {
		const kept: Checkpoint[] = [];
		const phases: string[] = [];
		const steps = [{ tool: 'img.upper' }, { tool: 'img.fail' }, { tool: 'img.split' }, { tool: 'zip' }];
		const damaged: Executor = {
			run: (tool, files, params, hooks) => (tool.id === 'img.fail' ? Promise.reject(new ToolError('broken file')) : executor().run(tool, files, params, hooks))
		};
		const result = await runPipeline(steps, [txt('a', 'x')], {
			registry,
			executor: damaged,
			events: { onCheckpoint: (c) => kept.push(c), onStep: (i, phase) => phases.push(`${i} ${phase}`), onLog: (m) => phases.push(renderMessage(m)) }
		});
		expect(result).toMatchObject({ files: [], errors: [{ step: 1, message: 'broken file' }] });
		expect(phases).toEqual(['0 start', '0 done', '1 start', '1 failed']);
		expect(kept.at(-1)).toMatchObject({ finished: 1 });
		expect(await read(kept.at(-1)!.files[0]!)).toBe('X');
	});
});
