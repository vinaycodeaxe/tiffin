<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import type { MediaJob } from './job.svelte.js';

	let {
		job,
		label,
		focus = false,
		oncancel
	}: {
		job: MediaJob;
		label: string;
		/** Take the focus when this replaces the button that started the work. */
		focus?: boolean;
		oncancel?: () => void;
	} = $props();
	let row = $state<HTMLElement>();

	$effect(() => {
		if (focus) row?.querySelector('button')?.focus();
	});
</script>

{#if job.busy}
	<div class="progress">
		<p role="status">{tr(job.status)}</p>
		<div class="row" bind:this={row}>
			<progress max="1" value={job.progress} aria-label={label}></progress>
			<Button
				icon="x"
				onclick={() => {
					job.stop();
					oncancel?.();
				}}
			>
				{tr('Cancel')}
			</Button>
		</div>
	</div>
{/if}
{#if job.error}<p role="alert">{tr(job.error)}</p>{/if}

<style>
	.progress {
		display: grid;
		gap: var(--s-2);
	}
	progress {
		flex: 1 1 10rem;
		min-width: 0;
		accent-color: var(--accent);
	}
</style>
