<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { stateOf, tasks } from './tasks.svelte.js';

	/**
	 * Keeps tasks from being lost by a slip, on whichever page somebody is: closing or reloading the tab asks first, files
	 * dropped beside a drop zone don't open in its place, and the screen stays on.
	 */
	const working = $derived(
		tasks.items.some((task) => stateOf(task) === 'working' && task.run?.shown)
	);

	afterNavigate(({ from, to }) => {
		if (from && from.url.pathname !== to?.url.pathname) tasks.tidy();
	});

	// The browser's own event, as SvelteKit doesn't call beforeNavigate when it loads a page anew by itself. It does that
	// after a release, when the code of the next page is gone.
	$effect(() => {
		if (!tasks.precious) return;
		const ask = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			// For browsers from before 2024.
			event.returnValue = '';
		};
		addEventListener('beforeunload', ask);
		return () => removeEventListener('beforeunload', ask);
	});

	$effect(() => {
		if (!tasks.items.length) return;
		const refuse = (event: DragEvent) => {
			// A drop zone has taken it already.
			if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return;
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
</script>
