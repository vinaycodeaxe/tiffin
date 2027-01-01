import { browser } from '$app/env';
import type { Executor, TFile, UiMessage } from '@tiffin/core';
import type { RunState } from '#lib/engine/run.svelte.js';
import { loadError } from '#lib/offline.js';

let runtime: typeof import('./runtime.js') | undefined;

/** What runs tasks. Ask for it as soon as there are files, so that nobody waits for it. */
export async function loadRuntime() {
	runtime ??= await import('./runtime.js');
	await runtime.loadEngine();
	return runtime;
}

/**
 * Makes a task that outlives the component that asks for it. Svelte ties each $derived to the component in which it was
 * created: once that is gone, it keeps its last value for good.
 */
export function outlive<T extends Task>(make: () => T): T {
	if (!browser) return make();
	let task!: T;
	$effect.root(() => void (task = make()));
	return task;
}

/**
 * Something that somebody wants done, with all that its page shows: files, settings, how far it is and what came of it. It
 * belongs to Tiffin and not to the page, so it goes on when the page goes, and a page can show it again.
 */
export abstract class Task {
	/** For the browser's history, which outlives a reload. A number could stand for another task by then. */
	id = crypto.randomUUID?.() ?? String(Math.random());
	files = $state.raw<TFile[]>([]);
	/** Made from an example, which nobody would miss. */
	sample = $state(false);
	/** How it goes. There is none before it begins. */
	run = $state.raw<RunState>();
	/** Why it couldn't even begin. */
	problem = $state.raw<UiMessage>();
	/** Where it's on show. Otherwise it's in the background. */
	place = $state.raw<object>();
	/** Somebody has seen how it ended. */
	seen = $state(false);
	/** What came of it is saved outside the browser. */
	saved = $state(false);
	/** A refresh doesn't lose it, because all that it needs is stored (keep.ts). */
	safe = $state(false);
	/** It's meant to begin, but what runs it isn't here yet. */
	private coming = $state.raw<object>();

	/** The tool or recipe, in the language of the page. */
	abstract readonly title: string;
	abstract readonly icon: string;
	/** For the colour of the icon. */
	abstract readonly category: string | undefined;
	/** What it works on. */
	abstract readonly inputs: TFile[];
	/** What comes of it is only here: it doesn't go on the shelf. */
	abstract readonly unshelved: boolean;
	/** The page that can show it. `locale`: of the page somebody comes from. */
	abstract href(locale?: string): string;

	/** Does the rest of a run that was at work before a refresh. `onEnter`: it has its place in the queue. */
	abstract carryOn(onEnter: () => void): Promise<void>;

	get running(): boolean {
		return !!this.coming || !!this.run?.running;
	}

	/** Files that are still needed (holdFiles). */
	get holds(): TFile[] {
		return this.run ? [...this.files, ...this.run.holds] : this.files;
	}

	/** Begins a run, or goes on with one. True once it's done, unless it was stopped, failed or was replaced. */
	protected async begin(
		work: (run: RunState, executor: Executor) => Promise<boolean>,
		again?: RunState
	): Promise<boolean> {
		this.problem = undefined;
		const parts = runtime ?? (await this.wait());
		if (!parts) return false;
		const run = (this.run = again ?? new parts.RunState());
		this.seen = this.saved = false;
		parts.tasks.begin(this);
		return (await work(run, parts.executor)) && run === this.run;
	}

	/** Nothing comes if that can't load, or if the task has been cleared by then. */
	private async wait() {
		const coming = (this.coming = {});
		try {
			const parts = await loadRuntime();
			if (coming === this.coming) return parts;
		} catch (error) {
			if (coming === this.coming) this.problem = loadError(error);
		} finally {
			if (coming === this.coming) this.coming = undefined;
		}
	}

	/** Ends it and forgets what came of it. Its files stay. */
	reset(): void {
		this.coming = undefined;
		this.run?.reset();
		this.run = undefined;
		this.problem = undefined;
		runtime?.tasks.forget(this);
	}
}
