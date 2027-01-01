<script lang="ts">
	import { untrack } from 'svelte';
	import TaskButton from './TaskButton.svelte';
	import TaskGuard from './TaskGuard.svelte';
	import TaskWatch from './TaskWatch.svelte';
	import { write } from './keep.js';
	import { tasks } from './tasks.svelte.js';

	/** Looks after everything that has begun in this tab. The page's header has it from the first file on (runtime.ts). */

	// What isn't here any more needn't be stored either.
	$effect(() => {
		if (tasks.items) untrack(write);
	});

	// Somebody has clicked on the message that a task is over. The service worker asks each tab whether it's here.
	$effect(() => {
		const worker = navigator.serviceWorker;
		const asked = ({ data, ports }: MessageEvent<{ type?: string; task?: string }>) => {
			const task = data.type === 'open-task' ? tasks.get(data.task) : undefined;
			if (!task) return;
			ports[0]?.postMessage('');
			void tasks.open(task);
		};
		worker?.addEventListener('message', asked);
		return () => worker?.removeEventListener('message', asked);
	});
</script>

<TaskGuard />
{#each tasks.items as task (task.id)}<TaskWatch {task} />{/each}
{#if tasks.away.length}<TaskButton />{/if}
<!-- There before it has something to say, or screen readers would miss the first message. -->
<p class="visually-hidden" aria-live="polite">{tasks.said}</p>
