import {
	ToolRegistry,
	type Executor,
	type JobHooks,
	type TFile,
	type ToolMeta
} from '@tiffin/core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

interface Job {
	files: string[];
	hooks: JobHooks;
	/** It gets its turn. */
	begin(): void;
	done(name?: string): void;
	fail(): void;
}
/** All jobs. Each works until the test ends it. */
let jobs: Job[];
/** Other tasks are at work, so every job waits until the test lets it begin. */
let full: boolean;
const executor: Executor = {
	run: (_tool, files, _params, hooks) =>
		new Promise((resolve, reject) => {
			const begin = () => hooks.onStart?.();
			if (full) hooks.onWait?.();
			else begin();
			hooks.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
			jobs.push({
				files: files.map(({ name }) => name),
				hooks,
				begin,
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

/** What has just happened gets through, and the clock hasn't moved. */
const settle = () => vi.advanceTimersByTimeAsync(0);

// It comes with the first run, which takes a moment that no fake clock knows of.
beforeAll(loadEngine);
beforeEach(() => {
	jobs = [];
	full = false;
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

describe('a run that waits for its turn', () => {
	const options = { registry, executor, sample: true };
	const one = [{ tool: 'a.one' }];
	const seconds = (ms = 0) => Math.round(ms / 1000);

	it('says so, and its clock starts with the work', async () => {
		full = true;
		const run = new RunState();
		void run.start(one, [file('a')], options);
		await settle();
		await pass(200);
		expect([run.queued, run.shown, run.seconds, run.minutes]).toEqual([true, true, 0, null]);
		expect(run.said).toEqual(['Waiting for another task to finish…']);
		jobs[0]!.begin();
		expect(run.queued).toBe(false);
		expect(run.said).toEqual(['a.one']);
		for (let i = 1; i <= 60; i++) {
			await pass(1);
			jobs[0]!.hooks.onProgress(i / 240);
		}
		expect([run.seconds, run.minutes]).toEqual([60, 3]);
		jobs[0]!.done();
		await settle();
		expect(seconds(run.durationMs)).toBe(60);
		expect(seconds(run.steps[0]!.ms)).toBe(60);
	});

	it('keeps its times and its time left when it waits in the middle', async () => {
		const run = new RunState();
		void run.start([...one, { tool: 'a.join' }], ['a', 'b', 'c'].map(file), options);
		await settle();
		await pass(1);
		for (let i = 1; i <= 40; i++) {
			await pass(1);
			for (const { hooks } of jobs) hooks.onProgress(i / 80);
		}
		full = true;
		jobs[0]!.done();
		jobs[1]!.done();
		await settle();
		await pass(1);
		// The third file waits, and nothing else is at work.
		expect([run.queued, run.seconds]).toEqual([true, 41]);
		const { minutes } = run;
		expect(minutes).not.toBeNull();
		await pass(300);
		expect([run.minutes, run.seconds]).toEqual([minutes, 41]);
		jobs[2]!.begin();
		await pass(10);
		expect([run.queued, run.minutes, run.seconds]).toEqual([false, minutes, 51]);
		full = false;
		jobs[2]!.done();
		await settle();
		await pass(5);
		jobs[3]!.done();
		await settle();
		expect(run.status).toBe('done');
		expect(run.steps.map(({ ms }) => seconds(ms))).toEqual([51, 5]);
		expect(seconds(run.durationMs)).toBe(56);
	});

	it('doesn’t count as waiting while another of its files is at work, or for a moment between two', async () => {
		const run = new RunState();
		const seen: boolean[] = [];
		void run.start(one, ['a', 'b', 'c'].map(file), options);
		await pass(1);
		full = true;
		jobs[0]!.done();
		for (let i = 0; i < 30; i++) {
			await pass(1);
			seen.push(run.queued);
		}
		jobs[1]!.done();
		await settle();
		seen.push(run.queued);
		jobs[2]!.begin();
		await pass(5);
		seen.push(run.queued);
		expect(new Set(seen)).toEqual(new Set([false]));
		expect(run.seconds).toBe(36);
		run.reset();
	});

	it('counts from when its last job ended, however late that shows, and also while the computer sleeps', async () => {
		const run = new RunState();
		void run.start(one, ['a', 'b', 'c'].map(file), options);
		await pass(10);
		full = true;
		jobs[0]!.done();
		await pass(1);
		jobs[1]!.done();
		await settle();
		now += 600_000;
		await pass(1);
		expect([run.queued, run.seconds]).toEqual([true, 11]);
		now += 600_000;
		await pass(1);
		jobs[2]!.begin();
		await pass(4);
		expect(run.seconds).toBe(15);
		run.reset();
	});

	it('can be stopped, and waits again when it goes on', async () => {
		const run = new RunState();
		const steps = [...one, { tool: 'a.join' }];
		void run.start(steps, [file('a')], options);
		await pass(40);
		full = true;
		jobs[0]!.done();
		await settle();
		await pass(500);
		expect(run.queued).toBe(true);
		run.cancel();
		expect([run.queued, seconds(run.durationMs)]).toEqual([false, 40]);
		await pass(60);
		void run.resume(steps, [file('a')], options);
		await settle();
		await pass(100);
		expect([run.queued, run.seconds]).toEqual([true, 0]);
		// A job of the run before has nothing to say any more.
		jobs[1]!.begin();
		expect(run.queued).toBe(true);
		jobs[2]!.begin();
		await pass(5);
		jobs[2]!.done();
		await settle();
		expect([run.status, seconds(run.durationMs)]).toEqual(['done', 45]);
	});
});

describe('a run over a refresh', () => {
	const options = { registry, executor, sample: true };
	const steps = [{ tool: 'a.one' }, { tool: 'a.join' }];
	const started = 'The page was refreshed, so this step started again.';
	const seconds = (ms = 0) => Math.round(ms / 1000);

	/** The run as the next page gets it: stored as text, and its files apart from that. */
	function refresh(run: RunState, crashed = false) {
		const files: Blob[] = [];
		const text = JSON.stringify(run.save(), (_, value: unknown) =>
			value instanceof Blob ? { file: files.push(value) - 1 } : value
		);
		run.reset();
		const saved = JSON.parse(text, (_, value: { file?: number } | null) =>
			typeof value?.file === 'number' ? files[value.file] : value
		) as ReturnType<RunState['save']>;
		return RunState.revive(saved, crashed);
	}

	it('goes on after the finished steps, and says that the one at work began again', async () => {
		const before = new RunState();
		void before.start(steps, [file('a')], options);
		await pass(20);
		jobs[0]!.done('a2');
		await pass(10);
		jobs[1]!.hooks.onProgress(0.5);

		// A second one before it goes on changes nothing.
		const run = refresh(refresh(before));
		const phases = () => run.steps.map(({ phase }) => phase);
		expect([run.running, run.shown, run.again, run.percent]).toEqual([true, true, true, 0]);
		expect(phases()).toEqual(['done', 'running']);
		void run.carryOn(steps, [file('a')], options);
		await settle();
		expect([run.running, run.shown, run.again]).toEqual([true, true, true]);
		expect(phases()).toEqual(['done', 'running']);
		expect(jobs[2]!.files).toEqual(['a2']);
		await pass(5);
		jobs[2]!.done('all');
		await settle();
		expect([run.status, run.again]).toEqual(['done', false]);
		expect(run.results.map(({ name }) => name)).toEqual(['all']);
		// The step counts from when it began again, and the run from its start.
		expect(run.steps.map(({ ms }) => seconds(ms))).toEqual([20, 5]);
		expect(seconds(run.durationMs)).toBe(35);
		expect(run.notes.filter(({ text }) => text === started)).toHaveLength(1);
	});

	it('doesn’t do finished files of a step again', async () => {
		const before = new RunState();
		const files = ['a', 'b', 'c'].map(file);
		void before.start([{ tool: 'a.one' }], files, options);
		await pass(10);
		jobs[1]!.done('b2');
		await pass(10);

		const run = refresh(before);
		expect([run.again, listed(run)]).toEqual([false, ['a queued', 'b done', 'c queued']]);
		void run.carryOn([{ tool: 'a.one' }], files, options);
		await settle();
		expect(jobs.slice(3).map(({ files }) => files)).toEqual([['a'], ['c']]);
		jobs[3]!.done('a2');
		jobs[4]!.done('c2');
		await settle();
		expect(run.results.map(({ name }) => name)).toEqual(['a2', 'b2', 'c2']);
	});

	it('goes on in the middle of a step that has kept how far it was, also after Stop', async () => {
		const [step, files] = [[{ tool: 'a.one' }], [file('a')]];
		const before = new RunState();
		void before.start(step, files, options);
		await settle();
		const words = { kind: 'words' as const, lines: [{ at: 5, text: 'Good morning.' }] };
		jobs[0]!.hooks.onShow?.(words);
		jobs[0]!.hooks.onProgress(0.25);
		jobs[0]!.hooks.onKeep?.({ upTo: 5 });
		await pass(20);

		const run = refresh(before);
		expect([run.again, run.percent, run.look]).toEqual([false, 25, words]);
		void run.carryOn(step, files, options);
		await settle();
		expect([jobs[1]!.hooks.kept, run.again, run.percent, run.look]).toEqual([
			{ upTo: 5 },
			false,
			25,
			words
		]);
		jobs[1]!.hooks.onProgress(0.5);
		jobs[1]!.hooks.onKeep?.({ upTo: 10 });
		await pass(10);
		run.cancel();

		void run.resume(step, files, options);
		await settle();
		expect(jobs[2]!.hooks.kept).toEqual({ upTo: 10 });
		jobs[2]!.done('a2');
		await settle();
		expect([run.status, seconds(run.steps[0]!.ms)]).toEqual(['done', 30]);
	});

	it('waits again when it waited, without a word about that', async () => {
		full = true;
		const before = new RunState();
		void before.start(steps, [file('a')], options);
		await settle();
		await pass(60);
		const run = refresh(before);
		const entered = vi.fn();
		void run.carryOn(steps, [file('a')], { ...options, onEnter: entered });
		expect(entered).not.toHaveBeenCalled();
		await pass(60);
		expect(entered).toHaveBeenCalled();
		expect([run.queued, run.shown, run.again, run.seconds]).toEqual([true, true, false, 0]);
		jobs[1]!.begin();
		await pass(5);
		expect([run.queued, run.seconds, seconds(run.save().durationMs as number)]).toEqual([
			false,
			5,
			5
		]);
		run.reset();
	});

	it('is as it was when it was over', async () => {
		const before = new RunState();
		void before.start(steps, [file('a')], options);
		await pass(40);
		jobs[0]!.done('a2');
		await pass(1);
		jobs[1]!.fail();
		await settle();
		const failed = before.save();
		const run = refresh(before);
		expect(run.save()).toEqual(failed);
		void run.resume(steps, [file('a')], options);
		await settle();
		expect(jobs[2]!.files).toEqual(['a2']);
		jobs[2]!.done('all');
		await settle();
		const done = run.save();
		expect(refresh(run).save()).toEqual(done);
	});

	it('doesn’t go on by itself after a crash, but can', async () => {
		const before = new RunState();
		void before.start(steps, [file('a')], options);
		await pass(20);
		jobs[0]!.done('a2');
		await pass(10);
		const run = refresh(before, true);
		expect([run.status, run.error]).toEqual(['cancelled', 'The tool stopped unexpectedly.']);
		expect(run.steps.map(({ phase }) => phase)).toEqual(['done', 'stopped']);
		expect(seconds(run.durationMs)).toBe(30);
		await pass(60);
		expect(jobs).toHaveLength(2);
		void run.resume(steps, [file('a')], options);
		await settle();
		expect(jobs[2]!.files).toEqual(['a2']);
		run.reset();
	});
});

it('always shows what a tool calls important, and once for all files', async () => {
	const run = new RunState();
	const steps = [{ tool: 'a.one' }, { tool: 'a.two' }];
	void run.start(steps, [file('a'), file('b')], { registry, executor });
	await pass(1);
	for (const { hooks } of jobs) {
		hooks.onLog('Not signed any more', true);
		hooks.onLog('3 MB → 1 MB');
	}
	for (let i = 0; i < 4; i++) {
		jobs[i]!.done();
		await pass(1);
	}
	expect(run.status).toBe('done');
	expect(Object.values(run.warnings)).toEqual(['Not signed any more']);
	expect(run.notes.filter(({ finding }) => finding).map(({ text }) => text)).toEqual([
		'3 MB → 1 MB',
		'3 MB → 1 MB'
	]);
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
