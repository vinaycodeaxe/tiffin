<script lang="ts" generics="T extends Task">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { goto, onNavigate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { focusFile } from '#lib/focus.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import type { Task } from './task.svelte.js';
	import { tab } from './tab.svelte.js';

	interface Props {
		/** A new task for this page, set the way `like` is. */
		make: (like?: T) => T;
		/** Whether this page can show a task. */
		fits: (task: Task) => task is T;
		children: Snippet<[task: T, another: () => void]>;
	}
	/**
	 * Where a page shows a task: the one that this entry of the browser's history names (`page.state.task`), or a new one.
	 * So Back leads to a task that was started here before, and Forward to the next one.
	 */
	let { make, fits, children }: Props = $props();

	const here = {};
	const find = (id: string | undefined) =>
		id
			? [...known, ...(tab.tasks?.items ?? [])].find(
					(task: Task): task is T => task.id === id && fits(task)
				)
			: undefined;
	/** All that this page has shown. History can lead to them again, whether they have begun or are over. */
	let known = $state.raw<T[]>([]);
	/** What the entry without a task showed: files that somebody has chosen, and nothing has begun with them yet. */
	let plain: T | undefined;
	let task = $state.raw(untrack(() => find(page.state.task) ?? make()));
	export const current = () => task;

	function show(next: T) {
		const before = task;
		if (!known.includes(next)) known = [...known, next];
		next.place = here;
		task = next;
		if (next !== before) leave(before);
	}

	function leave(old: T) {
		// Another page can have taken it already.
		if (old.place !== here) return;
		old.place = undefined;
		if (old.sample) old.reset();
		else tab.tasks?.leave(old);
	}

	onMount(() => {
		show(task);
		return () => leave(task);
	});
	$effect(() => holdFiles(known.flatMap((task) => task.holds)));

	let entry = page.state.task;
	let back = false;
	onNavigate(({ type }) => void (back = type === 'popstate'));
	$effect.pre(() => {
		const id = page.state.task;
		untrack(() => {
			if (id === entry) return;
			if (!entry && id !== task.id) plain = task;
			entry = id;
			// A link to this page in another language, or for another size, takes along what is on it.
			if (id || back || !fits(task)) show(find(id ?? (back ? plain?.id : id)) ?? make());
		});
	});

	// From when it begins, its entry in the history leads back to it.
	$effect(() => {
		if (!task.run || navigating.to || page.state.task === task.id) return;
		void goto(
			untrack(() => page.url.href),
			{ state: { task: task.id }, shallow: true, replace: true }
		);
	});

	/** This one goes on, and the page is free for the next. */
	async function another() {
		const next = make(task);
		known = [...known, next];
		await goto(page.url.href, { state: { task: next.id }, shallow: true });
		void focusFile();
	}
</script>

{#key task}
	{@render children(task, () => void another())}
{/key}
