import { goto } from '$app/navigation';
import { page } from '$app/state';
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { tr } from '#lib/i18n/messages.svelte.js';
import { shelf } from '#lib/stores/shelf.svelte.js';
import type { Task } from './task.svelte.js';

/** Something that took this long is still there for somebody who has left its page without saving it. */
export const LONG = 30_000;

/** What a task is at. */
export function stateOf({ run, running }: Task) {
	if (run?.waiting) return 'review';
	if (run?.queued) return 'queued';
	if (running) return 'working';
	return run?.status === 'done' ? 'ready' : run?.status === 'error' ? 'failed' : 'stopped';
}

/** How much of all its steps is done, 0 to 1. */
export function shareOf({ run }: Task): number {
	const steps = run?.steps ?? [];
	return steps.reduce((sum, { share }) => sum + share, 0) / (steps.length || 1);
}

/** In how many minutes all of it is done. Nobody knows while it waits, or while a recipe has more steps to come. */
export function minutesLeft(task: Task): number | null {
	const { run } = task;
	if (!run || stateOf(task) !== 'working' || run.at.at(-1) !== run.steps.length - 1) return null;
	return run.minutes;
}

/** The name of its file, or how many there are. */
export const nameOf = ({ inputs }: Task): string =>
	inputs.length === 1 ? inputs[0]!.name : tr('{count} files', { count: inputs.length });

/** How it ended, or what it waits for. */
export function outcome(task: Task): UiMessage {
	const state = stateOf(task);
	if (state === 'review') return uiLabel('Review before saving');
	if (state === 'failed') return uiLabel("That didn't work");
	if (state === 'stopped') return uiLabel('Stopped');
	const count = task.run?.results.length ?? 0;
	return phrase(count === 1 ? '{count} file ready' : '{count} files ready', { count });
}

/** Somebody has something to do or to see: it waits for them, has failed, or is over and nobody has looked yet. */
export function calls(task: Task): boolean {
	const state = stateOf(task);
	if (state === 'review' || state === 'failed') return true;
	// One that somebody has stopped themselves is no news.
	return !task.seen && (state === 'ready' ? !task.saved : state === 'stopped' && !!task.run?.error);
}

/** Whether the list keeps it when its page goes, or when somebody moves on. */
export function stays(task: Task): boolean {
	const { run, seen, saved } = task;
	if (task.running) return true;
	if (run?.status === 'done') return !saved && (!seen || run.durationMs >= LONG);
	return !!run?.kept || (!!run?.error && !seen);
}

/** Something would be lost with it: what it does right now, its finished steps, or a result that is only here. */
function precious(task: Task): boolean {
	const { run, sample, saved, unshelved } = task;
	if (sample || !run) return task.running && !sample;
	if (run.running) return true;
	return run.kept ? !run.saved : unshelved && !saved && run.results.length > 0;
}

/** Everything that has begun in this tab and isn't cleared yet. */
export class Tasks {
	items = $state.raw<Task[]>([]);
	/** The list: those that aren't on this page. */
	away = $derived(this.items.filter((task) => !task.place));
	/** Closing the tab would lose something. */
	precious = $derived(this.items.some(precious));
	/** For screen readers, on whichever page they are. */
	said = $state('');

	get(id: string | undefined): Task | undefined {
		return this.items.find((task) => task.id === id);
	}

	begin(task: Task): void {
		if (!this.items.includes(task)) this.items = [...this.items, task];
	}

	forget(task: Task): void {
		if (this.items.includes(task)) this.items = this.items.filter((item) => item !== task);
	}

	/** Its page doesn't show it any more. */
	leave(task: Task): void {
		if (!stays(task)) return this.forget(task);
		if (task.running) this.say(tr('{title} goes on in the background.', { title: task.title }));
	}

	say(text: string): void {
		// They only read out what has changed, so the same again gets a space that nobody hears.
		this.said = text === this.said ? `${text}\u00a0` : text;
	}

	/** Somebody has moved on to another page. */
	tidy(): void {
		const left = this.items.filter((task) => task.place || stays(task));
		if (left.length < this.items.length) this.items = left;
	}

	/** Stops and removes them all, or those that `which` picks. */
	clear(which: (task: Task) => boolean = () => true): void {
		for (const task of this.items.filter(which)) task.reset();
	}

	/** Whether removing it would lose something that is nowhere else. */
	last(task: Task): boolean {
		const { run, saved } = task;
		if (!run || run.running) return false;
		if (run.kept) return !run.saved;
		return (
			!saved && !run.results.every(({ blob }) => shelf.items.some((item) => item.blob === blob))
		);
	}

	/** Shows it on its page, the way it was. */
	async open(task: Task): Promise<void> {
		if (!task.place)
			await goto(task.href(page.params.lang), { state: { task: task.id }, persistState: true });
		// The part that matters can be code of its own, which takes a moment.
		let part: HTMLElement | null = null;
		for (let tries = 0; tries < 20 && !part; tries++) {
			await new Promise((done) => setTimeout(done, tries && 25));
			part = document.querySelector('main [data-task]');
		}
		if (!part || !task.place) return;
		const { top } = part.getBoundingClientRect();
		if (top < 130 || innerHeight - top < 500)
			part.scrollIntoView({ block: 'start', behavior: 'instant' });
		part.focus({ preventScroll: true });
	}
}

export const tasks = new Tasks();
