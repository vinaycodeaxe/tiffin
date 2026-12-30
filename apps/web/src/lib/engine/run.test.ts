import {
	ToolRegistry,
	type Executor,
	type JobHooks,
	type TFile,
	type ToolMeta
} from '@tiffin/core';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { prefs } from '#lib/stores/prefs.svelte.js';
import { stats } from '#lib/stores/stats.svelte.js';
import { loadEngine, RunState } from './run.svelte.js';

const tool = (id: string, batch: ToolMeta['batch'] = 'map') =>
	({
		id,
		title: id,
		batch,
		accepts: ['*/*'],
		produces: ['*/*'],
		params: []
	}) as unknown as ToolMeta;
const registry = new ToolRegistry([tool('a.one'), tool('a.two'), tool('a.join', 'reduce')]);
const file = (name: string): TFile => ({ name, type: 'text/plain', blob: new Blob(['x']) });

/** The jobs that have begun. Each works until the test ends it. */
let jobs: { files: string[]; hooks: JobHooks; done(name?: string): void; fail(): void }[];
const executor: Executor = {
	run: (_tool, files, _params, hooks) =>
		new Promise((resolve, reject) => {
			hooks.onStart?.();
			hooks.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
			jobs.push({
				files: files.map(({ name }) => name),
				hooks,
				done: (name) => resolve(name ? [file(name)] : files),
				fail: () => reject(new Error('broken'))
			});
		})
};

let now: number;
/** The clock moves on, second by second. */
async function pass(seconds: number) {
	for (let i = 0; i < seconds; i++) {
		now += 1000;
		await vi.advanceTimersByTimeAsync(1000);
	}
}

// It comes with the first run, which takes a moment that no fake clock knows of.
beforeAll(loadEngine);
beforeEach(() => {
	jobs = [];
	now = 0;
	vi.useFakeTimers();
	vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const listed = (run: RunState) => run.items.map(({ name, status }) => `${name} ${status}`);

it('lists each file once, also after a step is tried again', async () => {
	const run = new RunState();
	const steps = [{ tool: 'a.one' }, { tool: 'a.join' }, { tool: 'a.two' }];
	const files = ['a', 'b', 'c'].map(file);
	void run.start(steps, files, { registry, executor, sample: true });
	await pass(1);
	jobs[0]!.fail();
	jobs[1]!.done();
	await pass(1);
	jobs[2]!.done();
	await pass(1);
	expect(jobs[3]!.files).toEqual(['b', 'c']);
	jobs[3]!.fail();
	await pass(1);
	expect(run.status).toBe('error');
	const before = ['a error', 'b done', 'c done'];
	expect(listed(run)).toEqual(before);

	void run.resume(steps, files, { registry, executor, sample: true });
	await pass(1);
	expect(listed(run)).toEqual(before);
	jobs[4]!.done('all');
	await pass(1);
	expect(listed(run)).toEqual(['a error', 'all running']);
	jobs[5]!.fail();
	await pass(1);
	void run.resume(steps, files, { registry, executor, sample: true });
	await pass(1);
	expect(listed(run)).toEqual(['a error', 'all running']);
	run.reset();
});

it('doesn’t take finished files for speed when it goes on with the others', async () => {
	const run = new RunState();
	const files = Array.from({ length: 10 }, (_, i) => file(`${i}`));
	void run.start([{ tool: 'a.one' }], files, { registry, executor, sample: true });
	for (let i = 0; i < 5; i++) {
		await pass(60);
		jobs[i]!.done();
	}
	await pass(1);
	run.cancel();
	expect(run.kept?.made.filter(Boolean)).toHaveLength(5);

	const begun = jobs.length;
	void run.resume([{ tool: 'a.one' }], files, { registry, executor, sample: true });
	const said = new Set<number | null>();
	for (let i = 1; i <= 40; i++) {
		await pass(1);
		for (const { hooks } of jobs.slice(begun)) hooks.onProgress(i / 120);
		said.add(run.minutes);
	}
	// Two at a time take two minutes: five or six are left, never less than one.
	expect(run.percent).toBeGreaterThan(50);
	expect([...said].filter((minutes) => minutes !== null && minutes < 4)).toEqual([]);
	run.reset();
});

it('counts neither the time it waits for somebody nor the time the computer sleeps', async () => {
	const run = new RunState();
	void run.start([{ tool: 'a.one' }], [file('a')], { registry, executor, sample: true });
	await pass(20);
	now += 600_000;
	await pass(1);
	let looked!: () => void;
	const review = run.hold(new Promise<void>((done) => (looked = done)));
	await pass(30);
	now += 600_000;
	await pass(1);
	looked();
	await review;
	await pass(5);
	jobs[0]!.done();
	await pass(1);
	expect(run.status).toBe('done');
	expect(Math.round(run.durationMs / 1000)).toBe(20 + 5 + 1);
	expect(run.notes.every(({ at }) => at >= 0)).toBe(true);
});

it('doesn’t count the wait either when the run is stopped meanwhile', async () => {
	const run = new RunState();
	const steps = [{ tool: 'a.one' }, { tool: 'a.join' }];
	void run.start(steps, [file('a')], { registry, executor, sample: true });
	await pass(10);
	jobs[0]!.done();
	await pass(1);
	const { signal } = jobs[1]!.hooks;
	const review = run.hold(
		new Promise((_, stop) => signal.addEventListener('abort', () => stop(new Error('stopped'))))
	);
	await Promise.all([
		expect(review).rejects.toThrow('stopped'),
		pass(1200).then(() => run.cancel())
	]);
	expect(Math.round(run.durationMs / 1000)).toBe(11);
	// It was seconds of work, so nobody has to be asked before it goes.
	expect(run.precious).toBe(false);

	await pass(60);
	void run.resume(steps, [file('a')], { registry, executor, sample: true });
	await pass(3);
	jobs[2]!.done();
	await pass(1);
	expect(run.status).toBe('done');
	expect(Math.round(run.durationMs / 1000)).toBe(11 + 4);
	const times = run.notes.map(({ at }) => at);
	expect(times).toEqual(times.toSorted((a, b) => a - b));
});

it('knows whether everything that is finished has been saved', async () => {
	const run = new RunState();
	const files = ['a', 'b', 'c'].map(file);
	const options = { registry, executor, sample: true };
	void run.start([{ tool: 'a.one' }], files, options);
	await pass(40);
	jobs[0]!.done();
	await pass(1);
	run.cancel();
	expect(run.precious).toBe(true);
	run.saved = true;
	expect(run.precious).toBe(false);

	void run.resume([{ tool: 'a.one' }], files, options);
	await pass(1);
	run.cancel();
	expect(run.precious).toBe(false);

	void run.resume([{ tool: 'a.one' }], files, options);
	await pass(1);
	jobs.at(-1)!.done();
	await pass(1);
	run.cancel();
	expect(run.precious).toBe(true);
});

it('holds on to what there is to go on from, then to the results', async () => {
	const run = new RunState();
	const steps = [{ tool: 'a.one' }, { tool: 'a.join' }];
	const files = ['a', 'b'].map(file);
	const options = { registry, executor, sample: true };
	const held = () => run.holds.map(({ name }) => name);
	void run.start(steps, files, options);
	await pass(1);
	jobs[0]!.done('a2');
	await pass(1);
	// The other file still has to go through.
	expect(held()).toEqual(['a', 'b', 'a2']);
	jobs[1]!.done('b2');
	await pass(1);
	jobs[2]!.fail();
	await pass(1);
	expect(run.status).toBe('error');
	expect(held()).toEqual(['a2', 'b2']);
	void run.resume(steps, files, options);
	await pass(1);
	jobs[3]!.done('all');
	await pass(1);
	expect(held()).toEqual(['all']);
	run.reset();
	expect(held()).toEqual([]);
});

it('says how long a batch takes only once every step has been through a file', async () => {
	const run = new RunState();
	const steps = [{ tool: 'a.one' }, { tool: 'a.two' }];
	const files = ['a', 'b', 'c', 'd'].map(file);
	void run.start(steps, files, { registry, executor, sample: true });
	const said: (number | null)[] = [];
	/** Two files at a time: three seconds for the first step, five minutes for the second. */
	for (const pair of [0, 4]) {
		await pass(3);
		jobs[pair]!.done();
		jobs[pair + 1]!.done();
		for (let i = 1; i <= 100; i++) {
			await pass(3);
			for (const { hooks } of jobs.slice(pair + 2, pair + 4)) hooks.onProgress(i / 100);
			said.push(run.minutes);
		}
		jobs[pair + 2]!.done();
		jobs[pair + 3]!.done();
	}
	await pass(1);
	expect(run.status).toBe('done');
	expect(new Set(said.slice(0, 100))).toEqual(new Set([null]));
	// Then the rest takes five minutes more.
	const [first] = said.slice(100).filter((minutes) => minutes !== null);
	expect(first).toBeGreaterThanOrEqual(4);
	expect(first).toBeLessThanOrEqual(6);
});

it('names one milestone for a run that reaches several, and none of the others later', async () => {
	const run = new RunState();
	const recipe = async () => {
		void run.start([{ tool: 'a.one' }], [file('a')], { registry, executor, recipe: true });
		expect(run.milestone).toBeUndefined();
		await pass(1);
		jobs.at(-1)!.done();
		await pass(1);
		return run.milestone;
	};
	const almost = () => {
		stats.reset();
		stats.data = { ...stats.data, keptLocal: 2 ** 30 - 1 };
	};
	almost();
	// The first run, the first recipe, 100 MB and 1 GB.
	expect(await recipe()).toBe('1 GB kept off the cloud');
	expect(stats.data.milestones).toHaveLength(4);
	expect(await recipe()).toBeUndefined();

	almost();
	prefs.calm = true;
	expect(await recipe()).toBeUndefined();
	expect(stats.data.milestones).toHaveLength(4);
	prefs.calm = false;
	stats.reset();
});
