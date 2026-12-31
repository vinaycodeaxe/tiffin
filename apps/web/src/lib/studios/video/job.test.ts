import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderMessage, type ToolMeta } from '@tiffin/core';

vi.mock('svelte', async (original) => ({
	...(await original<typeof import('svelte')>()),
	onDestroy: () => {}
}));

/** Does only what the test tells it to. */
class FakeWorker {
	static all: FakeWorker[] = [];
	jobs: number[] = [];
	onmessage?: (event: { data: object }) => void;
	constructor() {
		FakeWorker.all.push(this);
	}
	postMessage(message: { type: string; id: number }) {
		if (message.type === 'run') this.jobs.push(message.id);
	}
	terminate() {}
	reply(data: object) {
		this.onmessage?.({ data: { id: this.jobs.at(-1), ...data } });
	}
}
const page = { hidden: false };
vi.stubGlobal('Worker', FakeWorker);
vi.stubGlobal('document', page);
vi.stubGlobal('location', { href: 'https://tiffin.test/' });
// Here only one big task works at a time.
vi.stubGlobal('navigator', { hardwareConcurrency: 4 });

const { executor } = await import('#lib/engine/executor.js');
// The first job loads this, and the pretended time wouldn't wait for it.
await import('#lib/storage/work-files.js');
const { MediaJob } = await import('./job.svelte.js');
const tool = {
	id: 'media.add-music',
	heavy: true,
	env: 'worker',
	params: []
} as unknown as ToolMeta;
const started = () => FakeWorker.all.reduce((n, worker) => n + worker.jobs.length, 0);
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('waits for its turn as long as it takes, then gives up after a minute of silence', async () => {
	const other = executor.run(
		tool,
		[],
		{},
		{
			signal: new AbortController().signal,
			onProgress: () => {},
			onLog: () => {}
		}
	);
	const job = new MediaJob(tool);
	const run = job.run([], { action: 'inspect' }, 'Checking the file…');
	await wait(300);
	expect([started(), job.busy, job.error]).toEqual([1, true, '']);
	expect(job.status).toBe('Waiting for another task to finish…');
	FakeWorker.all[0]!.reply({ type: 'done', files: [] });
	await other;
	await wait(59);
	expect([started(), job.busy, job.status]).toEqual([2, true, 'Checking the file…']);
	await wait(1);
	expect(await run).toBeUndefined();
	expect(job.busy).toBe(false);
	expect(renderMessage(job.error)).toContain('stopped responding');
});

it('doesn’t count the time in which the page is hidden', async () => {
	const job = new MediaJob(tool);
	const run = job.run([], {}, 'Starting…');
	await wait(50);
	page.hidden = true;
	await wait(600);
	page.hidden = false;
	await wait(50);
	expect([job.busy, job.error]).toEqual([true, '']);
	FakeWorker.all.at(-1)!.reply({ type: 'progress', fraction: 0.5, message: 'Halfway' });
	await wait(50);
	expect([job.progress, job.status]).toEqual([0.5, 'Halfway']);
	const file = { name: 'a.mp4', type: 'video/mp4', blob: new Blob(['a']) };
	FakeWorker.all.at(-1)!.reply({ type: 'done', files: [file] });
	expect(await run).toEqual([file]);
	expect([job.busy, job.error]).toEqual([false, '']);
});
