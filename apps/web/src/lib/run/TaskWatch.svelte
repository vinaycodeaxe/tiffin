<script lang="ts">
	import { untrack } from 'svelte';
	import { navigating, page } from '$app/state';
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { offerBell, ring } from './bell.js';
	import { follow } from './keep.js';
	import { rememberPage } from './page-memory.js';
	import type { Task } from './task.svelte.js';
	import { nameOf, outcome, stateOf, tasks } from './tasks.svelte.js';

	/** Somebody needs this long to see how it ended. With less, they were just leaving, so it stays in the list. */
	const GLANCE = 1000;

	/** Looks after one task, whichever page somebody is on. */
	let { task }: { task: Task } = $props();
	const at = $derived(stateOf(task));

	// Without a gap when it goes from its page to the background: large results are deleted when nothing holds them.
	$effect(() => holdFiles(task.holds));
	$effect(() => follow(task));
	$effect(() => rememberPage(task.href(page.params.lang)));

	$effect(() => {
		if (at === 'working' && task.run?.shown) offerBell(task.run);
	});

	$effect(() => {
		if (!task.run || task.run.told === at) return;
		task.run.told = at;
		if (at !== 'review' && at !== 'ready' && at !== 'failed') return;
		untrack(() => {
			const text = tr(outcome(task));
			void ring(task, plain(text), plain(`${nameOf(task)} · ${task.title}`));
			// On its own page, that says it.
			if (!task.place) tasks.say(`${task.title}, ${nameOf(task)}: ${text}`);
		});
	});

	$effect(() => {
		// The next page can take a moment to come. Meanwhile they aren't looking at this one any more.
		if (task.running || !task.place || task.seen || navigating.to) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const look = () => {
			clearTimeout(timer);
			if (!document.hidden) timer = setTimeout(() => (task.seen = true), GLANCE);
		};
		/** Whoever goes on with it, such as with a next step or a download, has seen it. */
		const use = ({ target }: Event) => {
			if ((target as Element).closest('main [data-task]')) task.seen = true;
		};
		look();
		document.addEventListener('visibilitychange', look);
		document.addEventListener('click', use, true);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', look);
			document.removeEventListener('click', use, true);
		};
	});
</script>
