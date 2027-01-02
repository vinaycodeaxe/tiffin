<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { AIMS } from '@tiffin/tools/security/serverlog/attempts';
	import type { Overview, Wanted } from '@tiffin/tools/security/serverlog/open';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { ServerDesk } from './server-desk.svelte.js';

	let { desk, overview }: { desk: ServerDesk; overview: Overview } = $props();

	const kinds = $derived(
		(
			[
				[true, '', uiLabel('All lines')],
				[overview.web, 'attempts', uiLabel('Attempts to get in')],
				[overview.web, 'answered', uiLabel('Attempts answered with success')],
				[overview.web, 'errors', uiLabel('Errors')],
				[overview.web, 'broken', uiLabel('Server errors')],
				[overview.ssh, 'worked', uiLabel('Sign-ins')],
				[overview.ssh, 'failed', uiLabel('Failed sign-ins')],
				[overview.strange.length, 'strange', uiLabel('Not understood')]
			] as [unknown, Wanted['only'], string][]
		).filter(([there]) => there)
	);
	const several = $derived(overview.files.length > 1);
</script>

<section class="card pane" aria-labelledby="log-lines">
	<h2 id="log-lines" tabindex="-1">{tr('Log lines')}</h2>
	<form
		onsubmit={(event) => {
			event.preventDefault();
			void desk.find();
		}}
	>
		<input
			class="input"
			type="search"
			autocomplete="off"
			spellcheck="false"
			aria-label={tr('Search')}
			placeholder={tr('Search')}
			bind:value={desk.wanted.text}
		/>
		<select
			class="input"
			aria-label={tr('Show')}
			bind:value={desk.wanted.only}
			onchange={() => desk.find()}
		>
			{#each kinds as [, value, label] (value)}
				<option {value}>{tr(label)}</option>
			{/each}
		</select>
		<Button type="submit" variant="primary" icon="list-filter">{tr('Apply filter')}</Button>
	</form>
	<TaskStatus task={desk.reading} oncancel={desk.stop} />
	{#if desk.lines}
		<p role="status">{tr('Lines: {count}', { count: desk.count.toLocaleString(language.intl) })}</p>
		{#if desk.lines.length}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (arrow keys scroll it) -->
			<ol tabindex="0" aria-label={tr('Log lines')}>
				{#each desk.lines as line (`${line.file}:${line.number}`)}
					<li>
						<span class="muted">
							{#if several}<bdi>{overview.files[line.file]!.name}</bdi> ·{/if}
							{line.number.toLocaleString(language.intl)}
							{#if line.status}· <strong>{line.status}</strong>{/if}
							{#if line.aim}· {tr(AIMS[line.aim])}{/if}
						</span>
						<code dir="ltr">{line.text}</code>
					</li>
				{/each}
			</ol>
			<div class="actions">
				{#if desk.count > desk.lines.length}
					<Button
						size="sm"
						icon="chevron-down"
						disabled={desk.reading.busy}
						onclick={() => desk.find(true)}
					>
						{tr('Show more')}
					</Button>
				{/if}
				<Button
					size="sm"
					icon="download"
					disabled={desk.saving.busy}
					onclick={() => desk.saveLines()}
				>
					{tr('Save these lines')}
				</Button>
			</div>
		{/if}
	{/if}
</section>

<style>
	form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	form input {
		flex: 3 1 14rem;
		min-width: 0;
	}
	form select {
		flex: 1 1 10rem;
		min-width: 0;
	}
	ol {
		display: grid;
		max-height: 44rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		list-style: none;
	}
	li {
		display: grid;
		gap: 2px;
		padding: var(--s-2);
		border-bottom: 1px solid var(--line);
		font-size: var(--fs-12);
	}
	li:last-child {
		border-bottom: 0;
	}
	code {
		padding: 0;
		background: none;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
