<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { CancelledError, messageDescription, type UiMessage } from '@tiffin/core';
	import { SETTINGS, type Kind } from '@tiffin/tools/security/hashes/make';
	import type { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import ProgressRibbon from '#lib/ui/ProgressRibbon.svelte';

	let { kind, worker }: { kind: Kind; worker: StudioWorker<'passwords'> } = $props();

	let times = $state.raw<{ id: string; ms: number | null }[]>([]);
	let share = $state<number | null>(null);
	let error = $state<UiMessage>('');

	async function measure() {
		error = '';
		times = [];
		share = 0;
		try {
			times = await worker.run('measure', { kind }, { progress: (now) => (share = now) });
		} catch (e) {
			if (!(e instanceof CancelledError)) error = messageDescription(e);
		}
		share = null;
	}
</script>

<details>
	<summary>{tr('How long does each setting take here?')}</summary>
	<div class="body">
		<p class="hint">
			{tr(
				'Your server can be faster or slower, so measure there as well. Under a second for each sign-in is a good aim.'
			)}
		</p>
		{#if times.length}
			<dl>
				{#each SETTINGS[kind] as s (s.id)}
					{@const ms = times.find((t) => t.id === s.id)?.ms}
					<div>
						<dt dir="ltr">{s.label}</dt>
						<dd>{ms == null ? tr('Not enough memory') : `${Math.round(ms)} ms`}</dd>
					</div>
				{/each}
			</dl>
		{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		{#if share !== null}
			<ProgressRibbon value={share} label={tr('Progress')} />
			<div class="row"><Button icon="x" onclick={() => worker.cancel()}>{tr('Stop')}</Button></div>
		{:else}
			<div class="row">
				<Button icon="timer" onclick={measure}>{tr('Measure on this device')}</Button>
			</div>
		{/if}
	</div>
</details>

<style>
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding-top: var(--s-1);
	}
	dl {
		display: grid;
		max-width: 30rem;
		margin: 0;
	}
	dl div {
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-bottom: 1px solid var(--line);
	}
	dt {
		font-family: var(--font-mono);
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		text-align: end;
		white-space: nowrap;
	}
</style>
