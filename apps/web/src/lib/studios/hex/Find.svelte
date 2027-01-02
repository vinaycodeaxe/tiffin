<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { asciiOf } from '@tiffin/tools/lib/hex-text';
	import { textEncodings, type Found } from '@tiffin/tools/lib/hex-search';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { HexEditor, Scan, Search } from './editor.svelte.js';
	import { showOffset } from './offsets';
	import PlaceList from './PlaceList.svelte';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		scan: Scan<Found>;
		search: Search;
		field?: HTMLInputElement;
	}
	let { editor, decimal, scan, search = $bindable(), field = $bindable() }: Props = $props();

	/** What the list belongs to. */
	let asked = $state('');
	let current = $state(-1);
	let fresh = $state(0);
	const query = $derived(JSON.stringify([search, editor.version]));
	const found = $derived(scan.result);

	/** The place nearest to the cursor on one side of it. At the end, it starts again from the other one. */
	export function step(by: -1 | 1): void {
		if (query !== asked || !found) return void find(by);
		if (!found.at.length) return;
		const { at } = found;
		let low = 0;
		let high = at.length;
		const from = by > 0 ? editor.start + 1 : editor.start;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (at[middle]! < from) low = middle + 1;
			else high = middle;
		}
		show(((by > 0 ? low : low - 1) + at.length) % at.length);
	}
	function show(index: number) {
		if (!found || index < 0) return;
		// After a change, the places in the list aren't right anymore.
		if (scan.version !== editor.version) return void find(1, index);
		current = index;
		editor.choose(found.at[index]!, found.length[index]);
	}
	/** Goes to the nearest place on one side, or to the one with this number. */
	async function find(by: -1 | 1 = 1, index?: number) {
		if (!search.text) return;
		const [blob, wanted, version] = [editor.doc.blob(), query, editor.version];
		const { kind, text, matchCase } = search;
		current = -1;
		// A chosen place counts as well, for the first search.
		if (
			await scan.run(uiLabel('Searching…'), version, (worker, progress) =>
				worker.run(
					'search',
					{ blob, query: kind === 'hex' ? { kind, text } : { kind, text, matchCase } },
					{ progress }
				)
			)
		) {
			asked = wanted;
			if (index !== undefined) show(Math.min(index, found!.at.length - 1));
			else if (by > 0 && editor.count === 1 && found?.at.length && editor.start <= found.at[0]!)
				show(0);
			else step(by);
		}
	}

	/** What's around a place, as letters. Read only for the ones on screen. */
	function around(at: number, length: number) {
		void fresh;
		const from = Math.max(0, at - 8);
		const bytes = editor.doc.peek(from, Math.min(length, 32) + 24);
		if (!bytes) {
			void editor.doc.load(from, Math.min(length, 32) + 24).then(
				() => fresh++,
				() => {}
			);
			return '';
		}
		return asciiOf(bytes, '·');
	}
</script>

<Segmented
	label={tr('Find')}
	size="sm"
	bind:value={search.kind}
	options={[
		{ value: 'text', label: uiLabel('Text') },
		{ value: 'hex', label: 'Hex' },
		{ value: 'regex', label: uiLabel('Pattern') }
	]}
/>
<form
	class="search"
	onsubmit={(event) => {
		event.preventDefault();
		step(1);
	}}
>
	<input
		class="input mono"
		type="search"
		autocomplete="off"
		autocapitalize="off"
		spellcheck="false"
		aria-label={tr('Find')}
		placeholder={search.kind === 'text'
			? ''
			: search.kind === 'hex'
				? '4D 5A ?? 00'
				: 'v\\d+\\.\\d+'}
		bind:value={search.text}
		bind:this={field}
	/>
	<div class="actions">
		<Button type="submit" variant="primary" icon="search" disabled={!search.text}>
			{tr('Find')}
		</Button>
		<Button
			icon="arrow-up"
			aria-label={tr('Previous match')}
			disabled={!search.text}
			onclick={() => step(-1)}
		/>
		<Button
			icon="arrow-down"
			aria-label={tr('Next match')}
			disabled={!search.text}
			onclick={() => step(1)}
		/>
		{#if search.kind !== 'hex'}
			<label class="check">
				<input type="checkbox" bind:checked={search.matchCase} />
				{tr('Match case')}
			</label>
		{/if}
	</div>
</form>
<TaskStatus task={scan.task} oncancel={scan.cancel} />
{#if found && !scan.task.busy}
	<p role="status">
		{found.total
			? tr('Found: {count}', { count: found.total.toLocaleString(language.intl) })
			: tr('Not found')}
	</p>
	{#if found.at.length}
		<PlaceList
			label={tr('Found: {count}', { count: found.total.toLocaleString(language.intl) })}
			count={found.at.length}
			bind:current
			onpick={show}
			item={(i: number) => ({
				place: showOffset(found.at[i]!, decimal),
				text: around(found.at[i]!, found.length[i]!),
				tag: search.kind === 'text' ? textEncodings[found.kind[i]!] : undefined
			})}
		/>
	{/if}
{:else if search.kind === 'hex'}
	<p class="hint muted">{tr('A question mark stands for any digit.')}</p>
{:else if search.kind === 'regex'}
	<p class="hint muted">{tr('A regular expression. \\x00 to \\xFF stand for bytes.')}</p>
{/if}

<style>
	.search {
		display: grid;
		gap: var(--s-2);
	}
</style>
