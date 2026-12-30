<script lang="ts">
	import { untrack } from 'svelte';
	import { beforeNavigate, type BeforeNavigate } from '$app/navigation';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import { offerBell, ring } from './bell.js';
	import { tab } from './tab.svelte.js';
	import { parts, timeLeftText } from './texts.js';

	interface Props {
		run: RunState;
		/** The name of the tool or recipe. */
		title: string;
		/** This navigation keeps the page, and with it the run. */
		stays?: (navigation: BeforeNavigate) => boolean;
		/** It's over, but wasn't stopped. */
		onended?: () => void;
	}
	/**
	 * Keeps a run, and what is kept of one that failed, from being lost by accident: leaving asks first, files dropped on
	 * the page don't open in its place, and the screen stays on. For people who do something else meanwhile, the browser's
	 * tab says how far it is, and a message that it's over if they want one.
	 */
	let { run, title, stays, onended }: Props = $props();
	const working = $derived(run.running && run.shown && !run.waiting);

	beforeNavigate((navigation) => {
		if (!(run.running || run.precious) || stays?.(navigation)) return;
		// Closing or reloading the page gets the browser's own question instead.
		if (navigation.type === 'leave') return navigation.cancel();
		const question = run.running
			? tr('This is still running. Leave and lose it?')
			: tr('What’s done so far would be lost.');
		if (!confirm(question)) navigation.cancel();
	});

	$effect(() => {
		if (!run.running && !run.kept) return;
		const refuse = (event: DragEvent) => {
			if (!event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = 'none';
		};
		addEventListener('dragover', refuse);
		addEventListener('drop', refuse);
		return () => {
			removeEventListener('dragover', refuse);
			removeEventListener('drop', refuse);
		};
	});

	$effect(() => {
		tab.working = working;
		return () => (tab.working = false);
	});

	$effect(() => {
		if (!working) return;
		let lock: WakeLockSentinel | undefined;
		let over = false;
		/** The browser lets go of it when the tab is hidden. */
		async function stayAwake() {
			if (over || document.hidden || (lock && !lock.released)) return;
			try {
				const held = await navigator.wakeLock.request('screen');
				if (over) void held.release();
				else lock = held;
			} catch {
				// Missing, or refused to save battery.
			}
		}
		const back = () => void stayAwake();
		back();
		document.addEventListener('visibilitychange', back);
		return () => {
			over = true;
			document.removeEventListener('visibilitychange', back);
			void lock?.release().catch(() => {});
		};
	});

	$effect(() => {
		if (working) offerBell(run);
	});

	const note = $derived.by(() => {
		if (run.waiting) return tr('Review before saving');
		if (!working) return '';
		const { percent, minutes, preparing, message } = run;
		const where = preparing === null ? undefined : parts(message).where;
		if (where) return tr(where);
		return `${percent}%` + (minutes === null ? '' : ` · ${tr(timeLeftText(minutes))}`);
	});
	$effect(() => {
		tab.note = note;
		return () => (tab.note = '');
	});

	// It goes on once they have looked.
	$effect(() => {
		if (run.waiting) untrack(() => void ring(run, note, title));
	});

	let ran = false;
	$effect(() => {
		const { status } = run;
		if (status === 'running') return void (ran = true);
		if (!ran) return;
		ran = false;
		if (status !== 'done' && status !== 'error') return;
		// Only the end of a run counts here, not what is done about it.
		untrack(() => {
			const { length: count } = run.results;
			const outcome =
				status === 'error'
					? tr("That didn't work")
					: tr(count === 1 ? '{count} file ready' : '{count} files ready', { count });
			void ring(run, outcome, title);
			onended?.();
		});
		if (!document.hidden) return;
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
