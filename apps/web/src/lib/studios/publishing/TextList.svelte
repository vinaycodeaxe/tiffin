<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		noteCategories,
		noteList,
		writingBytes,
		type NoteCategory
	} from '@tiffin/tools/lib/writing';
	import type { Intake } from './stills.svelte.js';
	import TextSource from './TextSource.svelte';
	import TextResult from './TextResult.svelte';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let text = $state('');
	let categories = $state<NoteCategory[]>([uiLabel('Hashtags')]);
	const list = $derived(noteList(text, categories));
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Collect items from notes')}>
		<fieldset>
			<legend>{tr('Include in the list')}</legend>
			<div class="row">
				{#each noteCategories as category (category)}
					<label class="check">
						<input type="checkbox" value={category} bind:group={categories} />{tr(category)}
					</label>
				{/each}
			</div>
		</fieldset>
		<p class="hint">
			{tr(
				'Use your own non-sensitive notes. Separate items with spaces or newlines. Dates use YYYY-MM-DD. Only HTTP and HTTPS links without logins, queries or fragments are included. Nothing is opened or contacted.'
			)}
		</p>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label={tr('Your notes')}
				value={text}
				onvalue={(value: string) => (text = value)}
				maxBytes={writingBytes}
				limitInput
			/>
			<TextResult label={tr('Unique items')} text={list.items.join('\n')} name="list.txt" />
		</div>
		<p role="status">
			{#if !categories.length}
				{tr('Choose at least one category.')}
			{:else}
				{tr(
					'Unique items: {count} · Duplicates removed: {duplicates}. Check the list before exporting.',
					{ count: list.items.length, duplicates: list.duplicates }
				)}
			{/if}
		</p>
	</section>
</Workspace>

<style>
	fieldset {
		min-width: 0;
		border: 0;
		padding: 0;
		margin: 0;
	}
	legend {
		font-weight: 600;
		margin-bottom: var(--s-2);
	}
</style>
