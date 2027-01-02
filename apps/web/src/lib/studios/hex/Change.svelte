<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { hexByte, readHex } from '@tiffin/tools/lib/hex-text';
	import { numberBytes, numberTypes, type NumberType } from '@tiffin/tools/lib/hex-values';
	import Button from '#lib/ui/Button.svelte';
	import type { HexEditor } from './editor.svelte.js';

	let { editor }: { editor: HexEditor } = $props();
	let kind = $state<'hex' | 'text' | NumberType>('hex');
	let little = $state(true);
	let text = $state('');
	const bytes = $derived(
		!text
			? null
			: kind === 'hex'
				? readHex(text.length % 2 ? text.replace(/^\s*([\da-f])\s*$/i, '0$1') : text)
				: kind === 'text'
					? new TextEncoder().encode(text)
					: numberBytes(text, kind, little)
	);
	const several = $derived(editor.count > 1);
</script>

<div class="fields">
	<label>
		{tr('Type')}
		<select class="input" bind:value={kind}>
			<option value="hex">Hex</option>
			<option value="text">{tr('Text')}</option>
			{#each numberTypes as type (type)}<option value={type}>{type}</option>{/each}
		</select>
	</label>
	<label class="wide">
		{tr('New value')}
		<input
			class="input mono"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder={kind === 'hex' ? '4D 5A 90 00' : kind === 'text' ? '' : '123'}
			aria-describedby="hex-new"
			bind:value={text}
		/>
	</label>
</div>
{#if kind !== 'hex' && kind !== 'text' && kind !== 'int8'}
	<label class="check">
		<input type="checkbox" bind:checked={little} />
		{tr('Little-endian')}
	</label>
{/if}
<p id="hex-new" class="hint muted">
	{#if bytes}
		<code>
			{Array.from(bytes.subarray(0, 16), hexByte).join(' ')}{bytes.length > 16 ? '…' : ''}
		</code>
		· {tr('{count} bytes', { count: bytes.length.toLocaleString(language.intl) })}
	{:else if text}
		{tr('This doesn’t fit the chosen type.')}
	{:else}
		{tr('It goes to the first chosen byte.')}
	{/if}
</p>
<div class="actions">
	<Button variant="primary" disabled={!bytes} onclick={() => editor.put(bytes!, 'overwrite')}>
		{tr('Overwrite')}
	</Button>
	<Button disabled={!bytes} onclick={() => editor.put(bytes!, 'insert')}>{tr('Insert')}</Button>
	{#if several}
		<Button disabled={!bytes} onclick={() => editor.put(bytes!, 'replace')}>{tr('Replace')}</Button>
		<Button disabled={!bytes} onclick={() => editor.fill(bytes!)}>
			{tr('Fill the chosen part')}
		</Button>
	{/if}
</div>
<div class="actions">
	<Button variant="danger" icon="trash" disabled={!editor.count} onclick={() => editor.remove()}>
		{tr('Delete bytes: {count}', { count: editor.count.toLocaleString(language.intl) })}
	</Button>
</div>
<label class="check">
	<input type="checkbox" bind:checked={editor.inserting} />
	{tr('Typing in the file moves the rest along')}
</label>

<style>
	.fields {
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
	}
</style>
