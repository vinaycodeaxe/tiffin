<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { changeTypes, describeChange } from '@tiffin/tools/lib/changes';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';
	import Result from './Result.svelte';
	import Reference from './Reference.svelte';

	let type = $state<(typeof changeTypes)[number]>('feat');
	let scope = $state('');
	let words = $state('');
	let breaking = $state(false);
	const result = $derived(preview(() => describeChange(type, scope, words, breaking)));
</script>

<Workspace>
	<div class="pair">
		<section class="card panel" aria-label={tr('Change details')}>
			<h2>{tr('Describe one change')}</h2>
			<div class="pair">
				<label>
					{tr('Type')}
					<select class="input" bind:value={type}>
						{#each changeTypes as choice (choice)}<option value={choice}>{choice}</option>{/each}
					</select>
				</label>
				<label>
					{tr('Scope (optional)')}
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						bind:value={scope}
						placeholder={tr('menu')}
					/>
				</label>
			</div>
			<label>
				{tr('Description')}
				<input
					class="input"
					autocomplete="off"
					spellcheck="false"
					bind:value={words}
					placeholder={tr('show seasonal items')}
				/>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={breaking} />
				{tr('Breaking change (!)')}
			</label>
			<div class="row">
				<Button
					size="sm"
					icon="play"
					onclick={() => {
						type = 'feat';
						scope = 'menu';
						words = 'show seasonal items';
						breaking = false;
					}}
				>
					{tr('Try a sample')}
				</Button>
				<Button
					size="sm"
					variant="ghost"
					onclick={() => {
						type = 'feat';
						scope = words = '';
						breaking = false;
					}}
				>
					{tr('Clear')}
				</Button>
			</div>
		</section>
		<section class="card panel" aria-label={tr('Change preview')}>
			<h2>{tr('Suggested wording')}</h2>
			{#if result.ok}
				<Result label={tr('Commit subject')} text={result.value.subject} />
				<Result label={tr('Branch label')} text={result.value.branch} />
			{:else if words || scope}
				<p role="alert">{tr(result.error)}</p>
			{:else}
				<p class="hint">{tr('Use a short verb phrase like “show seasonal items”.')}</p>
			{/if}
			<p class="hint">
				{tr(
					'Only your words are used. This does not read a repository or create a branch or commit.'
				)}
			</p>
			<Reference topic="git" />
		</section>
	</div>
</Workspace>
