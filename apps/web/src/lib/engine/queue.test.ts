import type { ToolMeta } from '@tiffin/core';
import { tools } from '@tiffin/tools/catalogue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Queue, roomOn, type Room, type Task } from './queue';

const MB = 2 ** 20;
const tool = (id: string, more: Partial<ToolMeta> = {}) =>
	({ id, batch: 'map', ...more }) as ToolMeta;
const video = tool('video', { heavy: true, memory: 900 });
const speech = tool('speech', { heavy: true, memory: 1500 });
const office = tool('office', { heavy: true, memory: 2000, packs: ['office'] });
const photo = tool('photo', { memoryFactor: 8 });
const cutout = tool('cutout', { heavy: true, heavyFrom: 20, memory: 300 });

const computer: Room = { places: 2, big: 3072 * MB, small: 1024 * MB, workers: 3 };
const phone: Room = { places: 1, big: 525 * MB, small: 175 * MB, workers: 2 };

/** A queue, and jobs in it that work until the test ends them. */
function start(room = computer) {
	const queue = new Queue(room);
	const run = (sizes: number[], ...tools: ToolMeta[]) =>
		queue.task(
			sizes.map((size) => size * MB),
			tools
		);
	const job = (tool: ToolMeta, task: Task | number = 1, mb?: number) => {
		const of = typeof task === 'number' ? run([task]) : task;
		const bytes = mb === undefined ? of.bytesFor(tool) : mb * MB;
		const stop = new AbortController();
		const it = { now: 'new', task: of, end: async () => {}, stop: () => stop.abort() };
		const turn = queue.enter(
			of,
			{ tool, bytes, worker: true },
			{
				signal: stop.signal,
				onProgress: () => {},
				onLog: () => {},
				onWait: () => (it.now = 'waits'),
				onStart: () => (it.now = 'works')
			}
		);
		turn.catch(() => (it.now = 'stopped'));
		it.end = async () => {
			(await turn)();
			it.now = 'over';
		};
		return it;
	};
	return { run, job };
}
const states = (...jobs: { now: string }[]) => jobs.map(({ now }) => now);

describe('big and small tasks', () => {
	it('lets two big ones work, and the others wait in the order they were started', async () => {
		const { job } = start();
		const [a, b, c, d] = [job(video), job(speech), job(video), job(video)];
		expect(states(a, b, c, d)).toEqual(['works', 'works', 'waits', 'waits']);
		await b.end();
		expect(states(a, c, d)).toEqual(['works', 'works', 'waits']);
		await a.end();
		expect(states(c, d)).toEqual(['works', 'works']);
	});

	it('lets one work at a time on a phone', async () => {
		const { job } = start(phone);
		const [a, b, small] = [job(video), job(video), job(photo)];
		expect(states(a, b, small)).toEqual(['works', 'waits', 'works']);
		await a.end();
		expect(b.now).toBe('works');
	});

	it('starts small ones at once, beside big ones and while others wait', async () => {
		const { job } = start();
		const big = [job(video, 5000), job(speech, 5000), job(video, 5000)];
		const small = [job(photo, 12), job(photo, 12), job(cutout, 4)];
		expect(states(...big, ...small)).toEqual([
			'works',
			'works',
			'waits',
			...Array<string>(3).fill('works')
		]);
		// Only so many workers, and so much memory. Then they wait for each other, not for the big ones.
		const more = job(photo, 12);
		expect(more.now).toBe('waits');
		await small[0]!.end();
		expect(more.now).toBe('works');
	});

	it('never keeps something waiting that takes just a moment', () => {
		const { job } = start(phone);
		const all = [job(video), job(video), job(photo, 9), job(photo, 9), job(photo, 9)];
		expect(states(...all)).toEqual(['works', 'waits', 'works', 'works', 'waits']);
		expect(job(tool('look', { memory: 0 }), 500).now).toBe('works');
	});

	it('goes by everything that a run has to do', () => {
		const { job, run } = start();
		job(video);
		job(video);
		expect(job(cutout, run([4, 4, 4], cutout)).now).toBe('works');
		expect(job(cutout, run(Array<number>(100).fill(4), cutout)).now).toBe('waits');
		// This one isn't slow, but it needs much memory.
		expect(job(photo, 200).now).toBe('waits');
	});

	it('knows what a device can do', () => {
		const device = { memoryBudget: 2048 * MB, bigTasks: 2, poolSize: 7 } as Parameters<
			typeof roomOn
		>[0];
		expect(roomOn(device)).toEqual({ places: 2, big: 3072 * MB, small: 1024 * MB, workers: 7 });
	});
});

describe('the real tools, beside two long videos', () => {
	const real = (id: string) => tools.find((tool) => tool.id === id)!;
	/** What a job does, with files of so many MB. */
	const beside = (id: string, mb: number) => {
		const { job } = start();
		const long = [job(real('media.transcribe'), 1100), job(real('media.compress'), 1100)];
		return states(...long, job(real(id), mb)).join(' ');
	};

	it.each([
		['a photo', 'image.remove-bg', 5],
		['a photo', 'image.blur-faces', 5],
		['a photo', 'image.passport', 5],
		['a photo', 'image.compress', 12],
		['a scanned page', 'image.ocr', 1],
		['a short PDF', 'pdf.compress', 8],
		['a letter', 'pdf.redact', 1],
		['a short clip', 'media.trim', 10],
		['a song', 'media.audio', 10],
		['all results in one ZIP', 'archive.zip', 3000]
	])('start at once if they take only seconds: %s, %s', (_, id, mb) => {
		expect(beside(id, mb)).toBe('works works works');
	});

	it('start at once on a phone, too, if they need little memory', () => {
		const { job } = start(phone);
		const long = job(real('media.compress'), 300);
		const small = [job(real('archive.zip'), 60), job(real('image.compress'), 1)];
		expect(states(long, ...small)).toEqual(['works', 'works', 'works']);
		expect(job(real('image.remove-bg'), 3).now).toBe('waits');
	});

	it.each([
		['media.subtitles', 500],
		['media.transcribe', 1],
		['pdf.compress', 200],
		['pdf.ocr', 20],
		['image.upscale', 2],
		['office.word-to-pdf', 1]
	])('wait if they can take minutes or need much memory: %s', (id, mb) => {
		expect(beside(id, mb)).toBe('works works waits');
	});
});

describe('the steps of one task', () => {
	it('go one after another when they are big, and small ones side by side', async () => {
		const { job, run } = start();
		const task = run([500, 500], video, photo);
		const [a, b] = [job(video, task), job(video, task)];
		const [c, d] = [job(photo, task, 2), job(photo, task, 2)];
		expect(states(a, b, c, d)).toEqual(['works', 'waits', 'works', 'works']);
		await a.end();
		expect(b.now).toBe('works');
	});

	it('keep their place until the last big one is done', async () => {
		const { job, run } = start();
		const task = run([500], speech, photo, video, photo);
		const first = job(speech, task);
		const [other, next] = [job(video), job(video)];
		await first.end();
		task.left([photo, video, photo]);
		await job(photo, task, 2).end();
		task.left([video, photo]);
		expect(states(other, next)).toEqual(['works', 'waits']);
		const last = job(video, task);
		expect(last.now).toBe('works');
		await last.end();
		expect(next.now).toBe('waits');
		task.left([photo]);
		expect(next.now).toBe('works');
	});

	it('give the place up while somebody looks at them, and come before later tasks after that', async () => {
		const { job, run } = start();
		const task = run([500], video, video);
		await job(video, task).end();
		const [a, b, c] = [job(video), job(video), job(video)];
		expect(states(a, b, c)).toEqual(['works', 'waits', 'waits']);
		task.rest();
		expect(states(a, b, c)).toEqual(['works', 'works', 'waits']);
		const again = job(video, task);
		expect(again.now).toBe('waits');
		await a.end();
		expect(states(again, c)).toEqual(['works', 'waits']);
	});
});

describe('stopping', () => {
	it('takes a waiting one out, and one at work makes room at once', async () => {
		const { job } = start();
		const [a, b, c, d] = [job(video), job(video), job(video), job(video)];
		c.stop();
		await new Promise((later) => setImmediate(later));
		expect(states(a, b, c, d)).toEqual(['works', 'works', 'stopped', 'waits']);
		a.task.rest();
		expect(states(b, d)).toEqual(['works', 'works']);
		await a.end();
		// What was over already doesn't make room a second time.
		const e = job(video);
		expect(e.now).toBe('waits');
		await b.end();
		expect(e.now).toBe('works');
	});
});

describe('what only one can use', () => {
	it('goes to one task after another, and nobody else waits for that', async () => {
		const { job } = start();
		const [a, b, c] = [job(office), job(office), job(video)];
		expect(states(a, b, c)).toEqual(['works', 'waits', 'works']);
		await a.end();
		expect(b.now).toBe('works');
	});

	it('is taken with the place, so that two tasks never wait for each other', async () => {
		const { job, run } = start();
		const [a, b] = [run([5], video, office), run([5], office, video)];
		const first = job(video, a);
		const second = job(office, b);
		expect(states(first, second)).toEqual(['works', 'waits']);
		await first.end();
		a.left([office]);
		const next = job(office, a);
		expect(states(next, second)).toEqual(['works', 'waits']);
		await next.end();
		a.left([]);
		expect(second.now).toBe('works');
	});
});

describe('videos in Firefox', () => {
	beforeEach(
		() =>
			void vi.stubGlobal('navigator', {
				userAgent: 'Mozilla/5.0 (X11; rv:162.0) Gecko/20100101 Firefox/162.0'
			})
	);
	afterEach(() => void vi.unstubAllGlobals());

	it('go one at a time, however short, and other tasks beside them', async () => {
		const { job } = start();
		const real = (id: string) => tools.find((tool) => tool.id === id)!;
		const a = job(real('media.compress'), 300);
		const b = job(real('media.subtitles'), 5);
		const c = job(real('media.transcribe'), 300);
		const d = job(real('image.remove-bg'), 3);
		expect(states(a, b, c, d)).toEqual(['works', 'waits', 'works', 'works']);
		await c.end();
		expect(b.now).toBe('waits');
		await a.end();
		expect(b.now).toBe('works');
	});
});

describe('memory', () => {
	it('is enough for all big ones, or the next one waits and nobody overtakes it', async () => {
		const { job } = start();
		const huge = tool('huge', { heavy: true, memoryFactor: 1 });
		const [a, b, c] = [job(video), job(huge, 3000), job(video)];
		expect(states(a, b, c)).toEqual(['works', 'waits', 'waits']);
		const small = job(photo, 5);
		expect(small.now).toBe('works');
		await a.end();
		expect(states(b, c)).toEqual(['works', 'waits']);
	});

	it('doesn’t keep one from working that needs more than there is', () => {
		const { job } = start();
		const giant = tool('giant', { heavy: true, memoryFactor: 1 });
		expect(states(job(giant, 9000), job(video), job(photo, 5))).toEqual([
			'works',
			'waits',
			'works'
		]);
	});

	it('is set aside for later steps, too', () => {
		const { job, run } = start();
		const huge = tool('huge', { heavy: true, memory: 3000 });
		job(video, run([5], video, huge));
		expect(job(video).now).toBe('waits');
	});
});

it('brings every task to its end, whatever they are made of', async () => {
	let seed = 7;
	const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	const kinds = [video, speech, office, photo, cutout, tool('huge', { heavy: true, memory: 5000 })];
	for (const room of [computer, phone])
		for (let round = 0; round < 40; round++) {
			const { job, run } = start(room);
			const plans = Array.from({ length: 6 }, () =>
				Array.from({ length: 1 + random(4) }, () => kinds[random(kinds.length)]!)
			);
			const working = new Map<Task, ToolMeta>();
			const all = plans.map(async (steps) => {
				const task = run([1 + random(60)], ...steps);
				for (const [i, step] of steps.entries()) {
					const it = job(step, task);
					while (it.now !== 'works') await new Promise((later) => setImmediate(later));
					if (step !== photo && step !== cutout) working.set(task, step);
					expect(working.size).toBeLessThanOrEqual(room.places);
					expect(
						[...working.values()].filter((step) => step === office).length
					).toBeLessThanOrEqual(1);
					for (let wait = random(4); wait; wait--)
						await new Promise((later) => setImmediate(later));
					working.delete(task);
					await it.end();
					task.left(steps.slice(i + 1));
				}
				task.rest();
				return 'done';
			});
			expect(await Promise.all(all)).toEqual(plans.map(() => 'done'));
		}
});
