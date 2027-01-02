<script lang="ts">
	import { onMount } from 'svelte';
	import { uiLabel } from '@tiffin/core';
	import type { Overview } from '@tiffin/tools/security/serverlog/open';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { ServerDesk } from './server-desk.svelte.js';

	let { desk, overview }: { desk: ServerDesk; overview: Overview } = $props();

	const making = new Task();
	const sources = $derived(
		(
			[
				[overview.counts.attempts, 'attempts', uiLabel('Attempts to get in')],
				[overview.counts.knocks, 'failures', uiLabel('Failed sign-ins')]
			] as [number, 'attempts' | 'failures', string][]
		).filter(([count]) => count)
	);
	// svelte-ignore state_referenced_locally
	let from = $state(sources[0]?.[1] ?? 'attempts');
	let least = $state(5);
	let as = $state<'plain' | 'nginx' | 'ufw'>('plain');
	let list = $state.raw<{ text: string; count: number; left: number }>();

	async function make() {
		await making.run(uiLabel('Reading rows…'), async () => {
			list = await desk.worker.run('blockList', { from, least: Math.max(1, least || 1), as });
		});
	}
	onMount(() => void make());
</script>

<section class="card pane" aria-labelledby="log-block">
	<h2 id="log-block" tabindex="-1">{tr('Addresses to block')}</h2>
	{#if sources.length}
		<div class="choices">
			{#if sources.length > 1}
				<div>
					<label for="log-block-from">{tr('Reason to block')}</label>
					<select id="log-block-from" class="input" bind:value={from} onchange={make}>
						{#each sources as [, value, label] (value)}
							<option {value}>{tr(label)}</option>
						{/each}
					</select>
				</div>
			{/if}
			<div>
				<label for="log-block-least">{tr('At least so many times')}</label>
				<input
					id="log-block-least"
					class="input"
					type="number"
					min="1"
					max="1000000"
					bind:value={least}
					oninput={make}
				/>
			</div>
			<div>
				<Segmented
					label={tr('Format')}
					bind:value={
						() => as,
						(next) => {
							as = next;
							void make();
						}
					}
					options={[
						{ value: 'plain', label: uiLabel('Plain list') },
						{ value: 'nginx', label: 'Nginx' },
						{ value: 'ufw', label: 'ufw' }
					]}
				/>
			</div>
		</div>
		<TaskStatus task={making} />
		{#if list}
			<p role="status">
				{tr('Addresses: {count}', { count: list.count.toLocaleString(language.intl) })}{list.left
					? ` · ${tr('Left out: {count}', { count: list.left.toLocaleString(language.intl) })}`
					: ''}
			</p>
			{#if list.count}
				<textarea
					class="input"
					dir="ltr"
					rows="10"
					readonly
					spellcheck="false"
					aria-labelledby="log-block"
					value={list.text}></textarea>
				<div class="actions">
					<CopyButton size="md" text={() => list!.text} />
					<Button
						icon="download"
						onclick={() =>
							desk.put(new Blob([list!.text], { type: 'text/plain' }), `-block-${as}`, 'txt')}
					>
						{tr('Save')}
					</Button>
				</div>
			{/if}
		{/if}
		<p class="hint muted">
			{tr(
				'Left out are addresses in your own network, those that somebody signed in from with SSH, those that mostly asked for ordinary pages, and search engines and apps of WordPress, by what they call themselves. A web log can’t say which address is yours, so look for it before you use this list. Behind one address can also be a whole company, and most of them change hands after some days.'
			)}
		</p>
	{:else}
		<p>{tr('Nothing to show here.')}</p>
	{/if}
</section>

<style>
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
		align-items: end;
	}
	.choices > div {
		display: grid;
		gap: var(--s-1);
	}
	label {
		font-size: var(--fs-14);
		font-weight: 550;
	}
	textarea {
		width: 100%;
		font-family: var(--font-mono);
		font-size: var(--fs-14);
	}
</style>
