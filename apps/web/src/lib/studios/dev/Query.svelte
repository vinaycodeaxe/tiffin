<script lang="ts">
	import { buildQuery, maxFields, type QueryField } from '@tiffin/tools/lib/query-string';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';
	import Result from './Result.svelte';

	const presets = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
	let base = $state('');
	let fields = $state<QueryField[]>([]);
	const result = $derived(preview(() => buildQuery(base, fields)));

	function add(name = '') {
		fields.push({ name, value: '' });
	}

	function move(from: number, to: number) {
		[fields[from], fields[to]] = [fields[to]!, fields[from]!];
	}
</script>

<Workspace>
	<section class="card panel" aria-label="Query fields">
		<div class="row between">
			<h2>Build a query</h2>
			<Button
				size="sm"
				variant="ghost"
				onclick={() => {
					base = '';
					fields = [];
				}}
			>
				Clear all
			</Button>
		</div>
		<label>
			Base link (optional)
			<input
				class="input mono"
				autocomplete="off"
				spellcheck="false"
				autocapitalize="off"
				placeholder="https://example.test/menu#lunch"
				bind:value={base}
			/>
		</label>
		<p class="hint">
			Enter unencoded names and values. Repeated and blank fields are kept in order, after any
			existing query and before the fragment. Links stay plain text and are never opened.
		</p>
		{#each fields as field, i (field)}
			<div class="entry">
				<label>
					Name {i + 1}
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						autocapitalize="off"
						bind:value={field.name}
					/>
				</label>
				<label>
					Value {i + 1}
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						autocapitalize="off"
						bind:value={field.value}
					/>
				</label>
				<div class="row">
					<Button
						size="sm"
						icon="arrow-up"
						aria-label="Move field {i + 1} up"
						disabled={!i}
						onclick={() => move(i, i - 1)}
					/>
					<Button
						size="sm"
						icon="arrow-down"
						aria-label="Move field {i + 1} down"
						disabled={i === fields.length - 1}
						onclick={() => move(i, i + 1)}
					/>
					<Button
						size="sm"
						variant="ghost"
						icon="trash"
						aria-label="Remove field {i + 1}"
						onclick={() => fields.splice(i, 1)}
					/>
				</div>
			</div>
		{/each}
		<div class="row">
			<Button
				variant="primary"
				icon="plus"
				disabled={fields.length >= maxFields}
				onclick={() => add()}
			>
				Add field
			</Button>
			<span class="hint">{fields.length} of {maxFields} fields</span>
		</div>
		<details>
			<summary>Add a campaign field</summary>
			<div class="row">
				{#each presets as name (name)}
					<Button size="sm" disabled={fields.length >= maxFields} onclick={() => add(name)}>
						{name}
					</Button>
				{/each}
			</div>
		</details>
	</section>
	<section class="card panel" aria-label="Query preview">
		<h2>Preview</h2>
		{#if !result.ok}
			<p role="alert">{result.error}</p>
		{:else if result.value.encoded || result.value.link}
			<label>
				Plain query (for reading only)
				<textarea
					class="input"
					readonly
					rows="2"
					autocomplete="off"
					spellcheck="false"
					value={result.value.plain}></textarea>
			</label>
			{#if result.value.encoded}
				<Result label="Encoded query" text={result.value.encoded} />
			{/if}
			{#if result.value.link}
				<Result label="Encoded link" text={result.value.link} />
			{/if}
			<p class="hint">Form encoding uses + for a space and %2B for a literal plus sign.</p>
		{:else}
			<p class="hint">Add a field or a base link to see a preview.</p>
		{/if}
	</section>
</Workspace>

<style>
	.entry {
		display: grid;
		gap: var(--s-2);
		align-items: end;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.entry .row {
		grid-column: 1 / -1;
	}
	@media (min-width: 700px) {
		.entry {
			grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
		}
		.entry .row {
			grid-column: auto;
		}
	}
	summary {
		min-height: 40px;
		cursor: pointer;
	}
</style>
