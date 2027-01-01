<script lang="ts" generics="T extends Task">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { goto, onNavigate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { focusFile } from '#lib/focus.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { outlive, type Task } from './task.svelte.js';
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
	const is =
		(id: string | undefined) =>
		(task: Task): task is T =>
			task.id === id && fits(task);
	const begun = () => tab.tasks?.items ?? [];

	const fresh = (like?: T) => outlive(() => make(like));

	let task = $state.raw(untrack(() => begun().find(is(page.state.task)) ?? fresh()));
	export const current = () => task;

	let shown = $state.raw<T[]>([]);
	/**
	 * All that history can lead to on this page, whether it has begun or is over. Only what has been saved needn't wait
	 * for somebody to come back to it.
	 */
	const known = $derived(shown.filter((one) => one === task || one.running || !one.saved));
	$effect(() => holdFiles(known.flatMap((one) => one.holds)));
	/** What the entry without a task showed: files that somebody has chosen, and nothing has begun with them yet. */
	let plain: T | undefined;

	function show(next: T) {
		const before = task;
		if (!shown.includes(next)) shown = [...known, next];
		next.place = here;
		task = next;
		// One that was over and isn't in the list is only known here.
		if (next.run) tab.tasks?.begin(next);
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
			if (!id && !back && fits(task)) return;
			const next = is(id ?? (back ? plain?.id : undefined));
			show(known.find(next) ?? begun().find(next) ?? fresh());
		});
	});

	// After a refresh on a busy computer, its task comes later than the page.
	const late = $derived(begun().find(is(page.state.task)));
	$effect(() => {
		if (late && late !== task && !task.run && !task.inputs.length) untrack(() => show(late));
	});

	// From when it begins, its entry in the history leads back to it.
	$effect(() => {
		if (!task.run || navigating.to || page.state.task === task.id) return;
		void goto(
			untrack(() => page.url.href),
			{ state: { task: task.id }, persistState: true, shallow: true, replace: true }
		);
	});

	/** This one goes on, and the page is free for the next. */
	async function another() {
		const next = fresh(task);
		shown = [...known, next];
		await goto(page.url.href, { state: { task: next.id }, persistState: true, shallow: true });
		void focusFile();
	}
</script>

{#key task}
	{@render children(task, () => void another())}
{/key}
