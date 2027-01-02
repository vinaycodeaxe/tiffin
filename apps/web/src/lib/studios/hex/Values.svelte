<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { byteFormats, type ByteFormat } from '@tiffin/tools/lib/hex-text';
	import { VALUE_BYTES, valuesAt } from '@tiffin/tools/lib/hex-values';
	import Button from '#lib/ui/Button.svelte';
	import type { HexEditor } from './editor.svelte.js';
	import { readOffset, showOffset } from './offsets';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		format: ByteFormat;
		/** Grows when bytes that were asked for are there. */
		fresh: number;
		oncopy: () => void;
		onsave: () => void;
	}
	let { editor, decimal, format = $bindable(), fresh, oncopy, onsave }: Props = $props();

	const FORMATS: Record<ByteFormat, string> = {
		hex: 'Hex',
		text: 'Text',
		c: 'C',
		python: 'Python',
		base64: 'Base64',
		dump: 'xxd'
	};
	const values = $derived.by(() => {
		void [editor.version, fresh];
		const bytes = editor.doc.peek(editor.start, VALUE_BYTES);
		return bytes?.length ? valuesAt(bytes) : [];
	});
	const show = (at: number) => showOffset(at, decimal);
	let from = $derived(show(editor.start));
	let to = $derived(show(Math.max(editor.start, editor.end - 1)));
	function choose() {
		const start = readOffset(from, { decimal, cursor: editor.cursor, size: editor.size });
		const end = readOffset(to, { decimal, cursor: editor.cursor, size: editor.size });
		if (start && end && end.at >= start.at) editor.choose(start.at, end.at - start.at + 1);
		else {
			from = show(editor.start);
			to = show(Math.max(editor.start, editor.end - 1));
		}
	}
</script>

<div class="fields">
	<label>
		{tr('First byte')}
		<input
			class="input mono"
			autocomplete="off"
			spellcheck="false"
			bind:value={from}
			onchange={choose}
		/>
	</label>
	<label>
		{tr('Last byte')}
		<input
			class="input mono"
			autocomplete="off"
			spellcheck="false"
			bind:value={to}
			onchange={choose}
		/>
	</label>
</div>
<div class="actions">
	<select class="input" aria-label={tr('Notation')} bind:value={format}>
		{#each byteFormats as name (name)}
			<option value={name}>{name === 'text' ? tr('Text') : FORMATS[name]}</option>
		{/each}
	</select>
	<Button icon="copy" disabled={!editor.count} onclick={oncopy}>{tr('Copy')}</Button>
	<Button icon="download" disabled={!editor.count} onclick={onsave}>{tr('Save this part')}</Button>
</div>
{#if values.length}
	<table dir="ltr">
		<caption class="visually-hidden">{tr('Values')}</caption>
		<thead>
			<tr>
				<td></td>
				<th scope="col">{tr('Little-endian')}</th>
				<th scope="col">{tr('Big-endian')}</th>
			</tr>
		</thead>
		<tbody>
			{#each values as value (value.name)}
				<tr>
					<th scope="row">{tr(value.name)}</th>
					{#if value.single}
						<td colspan="2">{value.little || '–'}</td>
					{:else}
						<td>{value.little || '–'}</td>
						<td>{value.big || '–'}</td>
					{/if}
				</tr>
			{/each}
		</tbody>
	</table>
	<p class="hint muted">
		{tr(
			'What the bytes from the first chosen one on can mean. Little-endian has the lowest byte first, as most files do.'
		)}
	</p>
{/if}

<style>
	.actions .input {
		flex: 1 1 5rem;
		width: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		table-layout: fixed;
	}
	thead td {
		width: 4.5rem;
	}
	th,
	td {
		padding: 5px 6px 5px 0;
		border-bottom: 1px solid var(--line);
		text-align: start;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	th {
		font-weight: 400;
		color: var(--muted);
	}
</style>
