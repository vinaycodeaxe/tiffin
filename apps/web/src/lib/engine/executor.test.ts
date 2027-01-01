import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToolRegistry, type Disk, type RunContext, type TFile, type ToolMeta } from '@tiffin/core';

/** Does only what the test tells it to. */
class FakeWorker {
	/** The worker of each job, in the order they began. */
	static jobs: FakeWorker[] = [];
	private job = 0;
	stopped = false;
	/** It's told to stop its job. */
	told = false;
	onmessage?: (event: { data: object }) => void;
	postMessage(message: { type: string; id: number }) {
		if (message.type === 'cancel') return void (this.told = true);
		this.job = message.id;
		FakeWorker.jobs.push(this);
	}
	terminate() {
		this.stopped = true;
	}
	reply(data: object) {
		this.onmessage?.({ data: { id: this.job, ...data } });
	}
}

/** What tools have stored, by name. */
const stored = new Set<string>();
vi.mock('#lib/storage/work-files.js', () => ({
	tab: 'this one',
	openTab: () => Promise.resolve(),
	hold: () => () => {},
	begun: () => {},
	jobDisk: (_: string, job: number): Disk => {
		let count = 0;
		return {
			create: (ext) => {
				const name = `${job}-${++count}.${ext}`;
				stored.add(name);
				return Promise.resolve({ name } as FileSystemFileHandle);
			},
			remove: (name) => Promise.resolve(void stored.delete(name))
		};
	},
	endJob: (job: number, results: string[] = []) => {
		for (const name of stored)
			if (name.startsWith(`${job}-`) && !results.includes(name)) stored.delete(name);
		return Promise.resolve();
	}
}));
let onPage: (files: TFile[], ctx: RunContext) => Promise<TFile[]>;
vi.mock('@tiffin/tools/runners.main', () => ({
	mainRunners: {
		page: () =>
			Promise.resolve({ run: (files: TFile[], _: object, ctx: RunContext) => onPage(files, ctx) })
	}
}));
vi.stubGlobal('Worker', FakeWorker);
vi.stubGlobal('document', { hidden: false });
vi.stubGlobal('location', { href: 'https://tiffin.test/' });
vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
const { executor } = await import('./executor.js');
const { loadEngine, RunState } = await import('./run.svelte.js');
await loadEngine();

const tool = (id: string, env: ToolMeta['env'], heavy: boolean) =>
	({
		id,
		title: id,
		env,
		heavy,
		params: [],
		batch: 'map',
		accepts: ['*/*']
	}) as unknown as ToolMeta;
const video = tool('video', 'worker', true);
const photo = tool('photo', 'worker', false);
const page = tool('page', 'main', true);
const file = (name: string): TFile => ({ name, type: 'text/plain', blob: new Blob([name]) });

function begin(tool: ToolMeta) {
	const stop = new AbortController();
	const run = executor.run(
		tool,
		[file('in')],
		{},
		{
			signal: stop.signal,
			onProgress: () => {},
			onLog: () => {}
		}
	);
	const it = { state: 'running', stop: () => stop.abort(), files: [] as string[] };
	run.then(
		(files) => Object.assign(it, { state: 'done', files: files.map(({ name }) => name) }),
		(error: Error) => (it.state = error.name)
	);
	return it;
}
const settle = () => vi.advanceTimersByTimeAsync(0);
/** The worker of the first job that began in a test, of the second and so on. */
const worker = (n: number) => FakeWorker.jobs[n - 1];

beforeEach(() => {
	vi.useFakeTimers();
	FakeWorker.jobs = [];
	stored.clear();
});
afterEach(() => void vi.useRealTimers());

it('stops one of two big jobs without touching the other, and the next one begins', async () => {
	const [a, b, c] = [begin(video), begin(video), begin(video)];
	await settle();
	expect([!!worker(1), !!worker(2), !!worker(3)]).toEqual([true, true, false]);
	expect(worker(1)).not.toBe(worker(2));
	a.stop();
	await settle();
	expect([a.state, b.state, worker(1)!.stopped, worker(2)!.stopped]).toEqual([
		'AbortError',
		'running',
		true,
		false
	]);
	expect(worker(3)).toBeDefined();
	worker(2)!.reply({ type: 'done', files: [file('b')] });
	worker(3)!.reply({ type: 'error', error: { name: 'Error', message: 'broken' } });
	await settle();
	expect([b.state, b.files, c.state]).toEqual(['done', ['b'], 'Error']);
});

it('ends the worker of a small tool only when that doesn’t hear the stop', async () => {
	const [a, b] = [begin(photo), begin(photo)];
	await settle();
	const [deaf, good] = [worker(1)!, worker(2)!];
	a.stop();
	b.stop();
	await settle();
	expect([a.state, b.state, deaf.told, good.told]).toEqual([
		'AbortError',
		'AbortError',
		true,
		true
	]);
	good.reply({ type: 'error', error: { name: 'AbortError', message: '' } });
	await vi.advanceTimersByTimeAsync(1000);
	expect([deaf.stopped, good.stopped]).toEqual([true, false]);
	begin(photo);
	await settle();
	expect(worker(3)).toBe(good);
	good.reply({ type: 'done', files: [] });
	await settle();
	// Without work, it lets go of its memory after a while.
	await vi.advanceTimersByTimeAsync(50_000);
	expect(good.stopped).toBe(false);
	await vi.advanceTimersByTimeAsync(20_000);
	expect(good.stopped).toBe(true);
});

it('keeps apart what two jobs on the page store, and deletes what isn’t a result', async () => {
	const ends: ((files: TFile[] | Error) => void)[] = [];
	const disks: Disk[] = [];
	onPage = async (_, { disk }) => {
		disks.push(disk!);
		const { name } = await disk!.create('mp4');
		await disk!.create('tmp');
		return new Promise((resolve, reject) =>
			ends.push((made) => {
				if (made instanceof Error) return reject(made);
				resolve(
					made.map((file) => ({ ...file, blob: Object.assign(file.blob, { stored: name }) }))
				);
			})
		);
	};
	const [a, b] = [begin(page), begin(page)];
	await settle();
	expect(stored.size).toBe(4);
	ends[0]!([file('a')]);
	await settle();
	expect([a.files, stored.size]).toEqual([['a'], 3]);
	b.stop();
	await settle();
	expect([b.state, stored.size]).toEqual(['AbortError', 1]);
	// It notices the stop later than the page does.
	await disks[1]!.create('mp4');
	ends[1]!(new Error('stopped'));
	await settle();
	expect([...stored].every((name) => name.endsWith('-1.mp4')) && stored.size).toBe(1);
});

it('keeps a place for a recipe until its last big step is done, but not while somebody looks at it', async () => {
	const registry = new ToolRegistry([video, photo]);
	const start = (...steps: ToolMeta[]) => {
		const run = new RunState();
		void run.start(
			steps.map(({ id }) => ({ tool: id })),
			[file('in')],
			{ registry, sample: true }
		);
		return run;
	};
	const done = async (n: number) => {
		worker(n)!.reply({ type: 'done', files: [file('out')] });
		await settle();
	};
	const recipe = start(video, photo, video, photo);
	await settle();
	const [b, c] = [start(video), start(video)];
	await settle();
	expect([recipe.queued, b.queued, c.queued]).toEqual([false, false, true]);
	await done(1);
	await done(3);
	// Its second big step goes on in the place of the first.
	expect([!!worker(4), c.queued]).toEqual([true, true]);
	await done(4);
	// Only a small one is left, so the third task begins.
	expect([recipe.running, c.queued]).toEqual([true, false]);
	await done(6);
	expect(recipe.status).toBe('done');

	const looked = start(video, video);
	await settle();
	expect(looked.queued).toBe(true);
	c.cancel();
	await settle();
	expect(looked.queued).toBe(false);
	const d = start(video);
	await settle();
	expect(d.queued).toBe(true);
	let go!: () => void;
	const review = looked.hold(new Promise<void>((resolve) => (go = resolve)));
	expect(d.queued).toBe(false);
	go();
	await review;
	for (const run of [b, d, looked]) run.reset();
	await settle();
});
