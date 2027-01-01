<script lang="ts">
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import { downloadAll } from '#lib/files.js';
	import { cameBack } from '#lib/focus.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import RunNotes from './RunNotes.svelte';
	import { clock } from './texts.js';

	interface Props {
		run: RunState;
		inputs: TFile[];
		/** Does the rest. Missing when that doesn't fit the settings any more. */
		ongoon?: () => void;
		/** Starts from the beginning. */
		onagain: () => void;
	}
	/** A run that failed or was stopped: why, what is finished and kept, and how to go on. */
	let { run, inputs, ongoon, onagain }: Props = $props();

	let heading = $state<HTMLElement>();
	const failed = $derived(run.status === 'error');
	const several = $derived(run.steps.length > 1);
	/** Counted from 1. */
	const step = $derived(
		run.steps.findIndex(({ phase }) => phase === 'failed' || phase === 'stopped') + 1
	);
	/** Files of a batch that are through. */
	const ready = $derived(run.kept?.made.filter((files) => files?.length).length ?? 0);
	/** It was only handed along. A file of a batch can also come out as large as it was. */
	const given = (file: TFile) =>
		inputs.some(
			({ name, type, blob }) =>
				blob === file.blob ||
				(!ready && name === file.name && type === file.type && blob.size === file.blob.size)
		);
	/** The step can go on in the middle. */
	const begun = $derived(!!run.kept?.begun);
	/** What the finished work made. The files it started with needn't be saved. */
	const made = $derived.by(() => {
		const { files = [], made = [] } = run.kept ?? {};
		const all = made.length ? made.flatMap((files) => files ?? []) : files;
		return all.filter((file) => !given(file));
	});
	const finished = $derived(run.kept?.finished ?? 0);
	const took = $derived(run.steps.slice(0, finished).reduce((ms, step) => ms + (step.ms ?? 0), 0));
	const details = $derived(
		[
			made.length === 1
				? made[0]!.name
				: made.length && !ready
					? tr('{count} files', { count: made.length })
					: '',
			took < 1000 ? '' : tr('Done in {time}', { time: clock(took) })
		]
			.filter(Boolean)
			.join(' · ')
	);
	const subtitles = $derived(
		made.length > 0 && made.every(({ type }) => /^(text\/vtt|application\/x-subrip)$/.test(type))
	);

	let panel = $state<HTMLElement>();
	onMount(() => {
		if (cameBack()) return;
		panel?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
		// The button that stopped it is gone. A failure is read out by itself.
		if (!failed) heading?.focus({ preventScroll: true });
	});

	async function save() {
		const { kept } = run;
		try {
			await downloadAll(made);
			// If it went on meanwhile, there can be more to save by now.
			if (run.kept === kept) run.saved = true;
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't put the files in a ZIP",
				body: 'Try again, or download them one by one.'
			});
		}
	}
</script>

{#if !failed && !run.kept && !run.error}
	<section class="card quiet" tabindex="-1" data-task bind:this={panel}>
		<RunNotes title={tr('Stopped. Nothing was saved.')} notes={run.notes} />
	</section>
{:else}
	<section
		class="card"
		class:failed
		role={failed ? 'alert' : undefined}
		aria-labelledby="stopped-h"
		tabindex="-1"
		data-task
		bind:this={panel}
	>
		<h2 id="stopped-h" tabindex="-1" bind:this={heading}>
			{#if !failed}
				{tr('Stopped')}
			{:else if several && step}
				{tr('Step {step} didn’t finish', { step })}
			{:else}
				{tr("That didn't work")}
			{/if}
		</h2>
		{#if run.error}<p>{tr(run.error)}</p>{/if}
		{#if finished || ready || begun || made.length}
			<p class="kept">
				<Icon name="check" size={18} stroke={2.5} />
				<span>
					<strong>
						{#if ready}
							{tr('{done} of {count} files done.', { done: ready, count: run.kept!.made.length })}
						{:else if finished > 1}
							{tr('Steps 1 to {step} are safe.', { step: finished })}
						{:else if finished}
							{tr('Step {step} is safe.', { step: finished })}
						{:else}
							{tr('What’s done is kept.')}
						{/if}
					</strong>
					{details}
				</span>
			</p>
		{/if}
		<div class="actions">
			{#if ongoon}
				<Button variant="primary" icon={failed ? 'refresh-cw' : 'play'} onclick={ongoon}>
					{#if ready}
						{tr('Go on with the other files')}
					{:else if several}
						{tr(failed ? 'Try step {step} again' : 'Go on with step {step}', {
							step: finished + 1
						})}
					{:else}
						{failed ? tr('Try again') : tr('Resume')}
					{/if}
				</Button>
			{:else if !run.kept}
				<Button icon="refresh-cw" onclick={onagain}>{tr('Try again')}</Button>
			{/if}
			{#if made.length}
				<Button icon="download" onclick={save}>
					{subtitles ? tr('Save the subtitles') : tr('Save what’s done')}
				</Button>
			{/if}
		</div>
		<RunNotes title={tr('What happened')} notes={run.notes} technical={run.technical} />
	</section>
{/if}

<style>
	section {
		display: grid;
		gap: 14px;
		padding: 20px var(--s-5) var(--s-3);
	}
	.failed {
		border-color: color-mix(in srgb, var(--danger) 40%, var(--line));
	}
	.quiet {
		padding-block: var(--s-2);
	}
	h2 {
		font-size: var(--fs-24);
		/* Tall letters stay inside the card. */
		padding-block-start: calc((var(--lines, 1.15) - 1.15) * 0.5em);
		outline: none;
	}
	p {
		max-inline-size: 62ch;
		color: var(--muted);
	}
	.kept {
		display: flex;
		gap: 10px;
		justify-self: stretch;
		max-inline-size: none;
		padding: 10px 14px;
		border-radius: 12px;
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	.kept > :global(svg) {
		flex: none;
		color: var(--success);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.actions:empty {
		display: none;
	}
	@media (width < 600px) {
		section {
			padding: var(--s-4) var(--s-4) var(--s-2);
		}
		.quiet {
			padding-block: var(--s-1);
		}
	}
</style>
