<script lang="ts">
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
	let categories = $state<NoteCategory[]>(['Hashtags']);
	const list = $derived(noteList(text, categories));
</script>

<Workspace>
	<section class="card panel" aria-label="Collect items from notes">
		<fieldset>
			<legend>Include in the list</legend>
			<div class="row">
				{#each noteCategories as category (category)}
					<label class="check">
						<input type="checkbox" value={category} bind:group={categories} />{category}
					</label>
				{/each}
			</div>
		</fieldset>
		<p class="hint">
			Use your own non-sensitive notes. Separate items with spaces or newlines. Dates use
			YYYY-MM-DD. Only HTTP and HTTPS links without logins, queries or fragments are included.
			Nothing is opened or contacted.
		</p>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label="Your notes"
				value={text}
				onvalue={(value: string) => (text = value)}
				maxBytes={writingBytes}
				limitInput
			/>
			<TextResult label="Unique items" text={list.items.join('\n')} name="list.txt" />
		</div>
		<p role="status">
			{#if !categories.length}
				Choose at least one category.
			{:else}
				Unique items: {list.items.length} · Duplicates removed: {list.duplicates}. Check the list
				before exporting.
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
