<script lang="ts">
	import type { Field } from '@tiffin/tools/lib/certificates';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import ColourField from '../design/ColourField.svelte';

	let {
		field = $bindable(),
		headers,
		across,
		onremove
	}: {
		field: Field;
		headers: string[];
		/** The page's width in millimetres. */
		across: number;
		onremove: () => void;
	} = $props();
	let input = $state<HTMLInputElement>();

	function insert(name: string) {
		const at = input?.selectionStart ?? field.text.length;
		field.text = `${field.text.slice(0, at)}{${name}}${field.text.slice(input?.selectionEnd ?? at)}`;
		input?.focus();
	}
</script>

<label>
	{tr('Text')}
	<input
		class="input"
		dir="auto"
		maxlength="300"
		autocomplete="off"
		bind:this={input}
		bind:value={field.text}
	/>
</label>
<label>
	{tr('Add a column from your list')}
	<select
		class="input"
		value=""
		onchange={(e) => {
			insert(e.currentTarget.value);
			e.currentTarget.value = '';
		}}
	>
		<option value="" disabled>{tr('Choose a column')}</option>
		{#each headers as name (name)}<option value={name}>{name}</option>{/each}
	</select>
</label>
<div class="pair">
	<label>
		{tr('Font')}
		<select class="input" bind:value={field.family}>
			<option value="sans">{tr('Plain style')}</option>
			<option value="serif">{tr('Formal style')}</option>
		</select>
	</label>
	<label>
		{tr('Size (points)')}
		<input class="input" type="number" min="6" max="200" bind:value={field.size} />
	</label>
</div>
<div class="row">
	<label class="check"><input type="checkbox" bind:checked={field.bold} />{tr('Bold')}</label>
	<label class="check"><input type="checkbox" bind:checked={field.italic} />{tr('Italic')}</label>
</div>
<div class="row">
	<Segmented
		label={tr('Align text')}
		bind:value={field.align}
		options={[
			{ value: 'left', label: 'Left' },
			{ value: 'center', label: 'Centre' },
			{ value: 'right', label: 'Right' }
		]}
	/>
</div>
<ColourField label={tr('Text colour')} bind:value={field.colour} />
<div class="places">
	<label>
		{tr('From left (mm)')}
		<input class="input" type="number" step="1" bind:value={field.x} />
	</label>
	<label>
		{tr('From top (mm)')}
		<input class="input" type="number" step="1" bind:value={field.y} />
	</label>
	<label>
		{tr('Width (mm)')}
		<input class="input" type="number" min="5" step="1" bind:value={field.width} />
	</label>
	<label>
		{tr('Most lines')}
		<input class="input" type="number" min="1" max="8" bind:value={field.lines} />
	</label>
</div>
<label>
	{tr('Line beside the text')}
	<select class="input" bind:value={field.rule}>
		<option value="none">{tr('None')}</option>
		<option value="below">{tr('Below')}</option>
		<option value="above">{tr('Above, for signing on')}</option>
	</select>
</label>
<div class="row">
	<Button size="sm" onclick={() => (field.x = Math.round((across - field.width) * 5) / 10)}>
		{tr('Centre on page')}
	</Button>
	<Button size="sm" variant="ghost" icon="trash" onclick={onremove}>{tr('Remove text')}</Button>
</div>

<style>
	.places {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
		gap: var(--s-3);
	}
</style>
