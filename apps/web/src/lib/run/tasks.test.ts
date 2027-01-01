import type { TFile } from '@tiffin/core';
import { expect, it, vi } from 'vitest';
import type { RunState } from '#lib/engine/run.svelte.js';
import { shelf } from '#lib/stores/shelf.svelte.js';
import type { Task } from './task.svelte.js';
import { calls, Tasks } from './tasks.svelte.js';

vi.mock('#lib/i18n/messages.svelte.js', () => ({ language: {}, tr: (text: string) => text }));

const file: TFile = { name: 'a.txt', type: 'text/plain', blob: new Blob(['a']) };
const kept = { files: [file] };
const [short, long] = [{ durationMs: 5000 }, { durationMs: 30_000 }];
const error = { error: 'It broke.' };

/** A task on a page: how its run is, and what else is known about it. */
function task(status: string, run: object = {}, about: object = {}) {
	const running = status === 'running';
	return {
		...{ title: 'Tool', place: {}, seen: true, saved: false, running, ...about },
		run: { status, running, steps: [], results: [], ...run } as unknown as RunState
	} as unknown as Task;
}
function begin(...all: Task[]) {
	const tasks = new Tasks();
	for (const one of all) tasks.begin(one);
	return tasks;
}

const unseen = { seen: false };
const saved = { saved: true };
it.each([
	['is at work', true, task('running', short)],
	['is ready and nobody has seen it', true, task('done', short, unseen)],
	['is ready, has been seen and took a moment', false, task('done', short)],
	['is ready, has been seen and took 30 s', true, task('done', long)],
	['is ready and downloaded', false, task('done', long, saved)],
	['was stopped with nothing finished', false, task('cancelled', long, unseen)],
	['was stopped with a finished step', true, task('cancelled', { ...long, kept })],
	['has failed and nobody has seen it', true, task('error', { ...short, ...error }, unseen)],
	[
		'has failed, has been seen and has nothing finished',
		false,
		task('error', { ...long, ...error })
	],
	['was cut off and nobody has seen it', true, task('cancelled', { ...short, ...error }, unseen)],
	['has failed with a finished step', true, task('error', { ...long, kept })]
])('when its page goes, a task that %s stays in the list: %s', (_, stays, one) => {
	const tasks = begin(one);
	one.place = undefined;
	tasks.leave(one);
	expect(tasks.away).toEqual(stays ? [one] : []);
	// Moving on to yet another page changes nothing about that.
	tasks.tidy();
	expect(tasks.away).toEqual(stays ? [one] : []);
});

it('forgets a downloaded one only when somebody moves on, and never the one on the page', () => {
	const [away, here] = [task('done', long, unseen), task('done', long, saved)];
	away.place = undefined;
	const tasks = begin(away, here);
	Object.assign(away, { seen: true, saved: true });
	expect(tasks.away).toEqual([away]);
	tasks.tidy();
	expect(tasks.items).toEqual([here]);
});

const results = [file];
const unshelved = { unshelved: true };
it.each([
	['work', true, task('running')],
	['work on a sample', false, task('running', {}, { sample: true })],
	['a finished step', true, task('error', { kept })],
	['a finished step that was saved', false, task('error', { kept, saved: true })],
	['a private result', true, task('done', { results }, unshelved)],
	[
		'a private result that was downloaded',
		false,
		task('done', { results }, { ...unshelved, ...saved })
	],
	['a result on the shelf', false, task('done', { results })]
])('closing the tab would lose something with %s: %s', (_, asks, one) => {
	expect(begin(one).precious).toBe(asks);
});

it('knows when removing one would lose its result', () => {
	const tasks = new Tasks();
	const one = task('done', { results });
	expect(tasks.last(one)).toBe(true);
	shelf.items = [{ ...file, id: '1', from: 'tool', added: 0 }];
	expect(tasks.last(one)).toBe(false);
	shelf.items = [];
	one.saved = true;
	expect(tasks.last(one)).toBe(false);
});

it('calls somebody for what waits for them, has failed or is news', () => {
	const all = {
		review: task('running', { waiting: true }),
		working: task('running'),
		queued: task('running', { queued: true }),
		failed: task('error'),
		stopped: task('cancelled', {}, unseen),
		'cut off': task('cancelled', error, unseen),
		ready: task('done', {}, unseen),
		seen: task('done'),
		downloaded: task('done', {}, { ...unseen, ...saved })
	};
	expect(Object.keys(all).filter((name) => calls(all[name as keyof typeof all]))).toEqual([
		'review',
		'failed',
		'cut off',
		'ready'
	]);
});
