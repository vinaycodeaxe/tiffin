<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { resolveParams, ToolError } from '@tiffin/core';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import { exactCuts, partsOf, splitChoice } from '@tiffin/tools/lib/split-plan';
	import { releaseMedia } from '#lib/files.js';
	import type { AssistProps } from './assist';

	/** Shows where the parts will begin and end before anything runs. */
	let { files, params, tool }: AssistProps = $props();

	const SHOWN = 12;
	const file = $derived(files[0]);
	let url = $state<string>();
	let el = $state<HTMLVideoElement>();
	let duration = $state(0);
	let failed = $state(false);

	$effect(() => {
		if (!file) return;
		const made = URL.createObjectURL(file.blob);
		url = made;
		failed = false;
		duration = 0;
		return () => releaseMedia(el, made);
	});

	const plan = $derived.by(() => {
		try {
			// The same limits as a run, so an empty or huge number shows what it would really do.
			const choice = splitChoice(tool ? resolveParams(tool.params, params) : params);
			return { parts: partsOf(duration, exactCuts(duration, choice)) };
		} catch (e) {
			return { error: e instanceof ToolError ? e.description : '' };
		}
	});
	const quick = $derived(params.method !== 'exact');

	function watch(start: number) {
		if (!el) return;
		el.currentTime = start;
		void el.play().catch(() => {});
	}
</script>

<section class="card assist" aria-label={tr('Where it will be cut')}>
	{#if failed}
		<p class="muted">
			{tr('This browser can’t preview “{name}”, but it may still be able to split it.', {
				name: file?.name
			})}
		</p>
	{:else if url}
		<video
			bind:this={el}
			src={url}
			controls
			playsinline
			preload="metadata"
			aria-label={file?.name}
			onloadedmetadata={() => (duration = Number.isFinite(el?.duration) ? el!.duration : 0)}
			onerror={() => (failed = true)}
		>
			<track kind="captions" />
		</video>
		{#if duration}
			{#if 'error' in plan}
				<p class="error" role="status">{tr(plan.error)}</p>
			{:else}
				<div class="bar" aria-hidden="true">
					{#each plan.parts as part, i (i)}
						<span style:flex-grow={part.end - part.start}></span>
					{/each}
				</div>
				<p aria-live="polite">
					{plan.parts.length === 1
						? tr('{length} long, so it stays in one part.', { length: formatTime(duration) })
						: tr('{length} long, split into {count} parts.', {
								length: formatTime(duration),
								count: plan.parts.length
							})}
				</p>
				<ol>
					{#each plan.parts.slice(0, SHOWN) as part, i (i)}
						{@const times = `${formatTime(part.start)}–${formatTime(part.end)}`}
						<li>
							<button
								type="button"
								aria-label={tr('Play part {part}', { part: `${i + 1} ${times}` })}
								onclick={() => watch(part.start)}
							>
								<strong>{i + 1}</strong>
								<span class="mono" dir="ltr">{times}</span>
							</button>
						</li>
					{/each}
					{#if plan.parts.length > SHOWN}
						<li class="muted">
							{tr('and {value} more', { value: plan.parts.length - SHOWN })}
						</li>
					{/if}
				</ol>
				<p class="muted small">
					{quick
						? tr('Quick keeps the original quality, but parts may start slightly early.')
						: tr('Exact starts each part at these times. It re-encodes the video.')}
				</p>
			{/if}
		{/if}
		{#if files.length > 1}
			<p class="muted small">{tr('The other videos are split the same way.')}</p>
		{/if}
	{/if}
</section>

<style>
	.assist {
		display: grid;
		gap: var(--s-3);
		padding: var(--s-4);
	}
	video {
		width: 100%;
		max-height: 50vh;
		border-radius: var(--r-tile);
		background: #000;
	}
	.bar {
		display: flex;
		gap: 3px;
		height: 12px;
	}
	.bar span {
		flex-basis: 0;
		min-width: 1px;
		border-radius: 3px;
		background: var(--accent);
		opacity: 0.75;
	}
	/* One row however many parts there are. If the height changed while a number is entered, the options
	   beside it would move and the next click would miss. */
	ol {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		margin: 0;
		padding: 3px;
		overflow-x: auto;
		list-style: none;
		white-space: nowrap;
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 36px;
		padding: 0 var(--s-3);
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-12);
		cursor: pointer;
	}
	button:hover {
		border-color: var(--accent);
	}
	@media (pointer: coarse) {
		button {
			min-height: 44px;
		}
	}
	.small {
		font-size: var(--fs-14);
	}
	.error {
		color: var(--danger);
		font-size: var(--fs-14);
	}
</style>
