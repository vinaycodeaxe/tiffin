<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import { tab } from './tab.svelte.js';
	import { headline, parts } from './texts.js';

	/** For people who do something in another tab meanwhile, this page's title says how far its task is. */
	let { run }: { run: RunState } = $props();
	const working = $derived(run.running && run.shown);

	$effect(() => {
		tab.working = working && !run.waiting;
		return () => (tab.working = false);
	});

	const note = $derived.by(() => {
		if (!working) return '';
		const { queued, waiting, percent, minutes, preparing, message } = run;
		if (waiting || queued) return tr(headline(run));
		const where = preparing === null ? undefined : parts(message).where;
		if (where) return tr(where);
		return `${percent}%` + (minutes === null ? '' : ` · ${tr(headline(run))}`);
	});
	$effect(() => {
		tab.note = note;
		return () => (tab.note = '');
	});

	// svelte-ignore state_referenced_locally (whether it has been at work since this page shows it)
	let ran = run.running;
	$effect(() => {
		const { running, status } = run;
		if (running) return void (ran = true);
		if (!ran) return;
		ran = false;
		if (!document.hidden || (status !== 'done' && status !== 'error')) return;
		// Until they are back.
		tab.note = status === 'done' ? '✓' : '✕';
		const seen = () => {
			if (!document.hidden) tab.note = '';
		};
		document.addEventListener('visibilitychange', seen, { once: true });
		return () => {
			document.removeEventListener('visibilitychange', seen);
			tab.note = '';
		};
	});
</script>
