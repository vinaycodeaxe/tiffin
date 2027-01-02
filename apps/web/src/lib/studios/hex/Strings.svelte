<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { stringKinds, type Strings } from '@tiffin/tools/lib/hex-strings';
	import Button from '#lib/ui/Button.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { HexEditor, Scan } from './editor.svelte.js';
	import { keepFresh } from './fresh.svelte.js';
	import { showOffset } from './offsets';
	import PlaceList from './PlaceList.svelte';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		scan: Scan<Strings>;
		/** The fewest letters a text has. */
		least: number;
		filter: string;
		onsave: (text: string) => void;
	}
	let {
		editor,
		decimal,
		scan,
		least = $bindable(),
		filter = $bindable(),
		onsave
	}: Props = $props();

	let current = $state(-1);
	const found = $derived(scan.result);
	const stale = $derived(!!found && scan.version !== editor.version);
	const listed = $derived.by(() => {
		if (!found) return [];
		const wanted = filter.trim().toLowerCase();
		const all = [...found.text.keys()];
		return wanted ? all.filter((i) => found.text[i]!.toLowerCase().includes(wanted)) : all;
	});

	function look() {
		const blob = editor.doc.blob();
		current = -1;
		void scan.run(uiLabel('Looking for text…'), editor.version, (worker, progress) =>
			worker.run('strings', { blob, least }, { progress })
		);
	}
	keepFresh(
		() => editor,
		() => scan,
		look
	);
	const save = () =>
		onsave(
			listed
				.map(
					(i) =>
						`${showOffset(found!.at[i]!, decimal)}\t${stringKinds[found!.kind[i]!]}\t${found!.text[i]}`
				)
				.join('\n')
		);
</script>

<div class="fields">
	<label>
		{tr('Fewest letters')}
		<input
			class="input"
			type="number"
			min="3"
			max="100"
			inputmode="numeric"
			bind:value={
				() => least,
				(value) => {
					if (!value || value < 3 || value > 100 || value === least) return;
					least = Math.round(value);
					look();
				}
			}
		/>
	</label>
	<label>
		{tr('Show only')}
		<input class="input" type="search" autocomplete="off" spellcheck="false" bind:value={filter} />
	</label>
</div>
<TaskStatus task={scan.task} oncancel={scan.cancel} />
{#if found && !scan.task.busy}
	<p role="status">
		{#if filter.trim()}
			{tr('{count} of {total}', {
				count: listed.length.toLocaleString(language.intl),
				total: found.text.length.toLocaleString(language.intl)
			})}
		{:else}
			{tr('Found: {count}', { count: found.total.toLocaleString(language.intl) })}
			{#if found.total > found.text.length}
				{tr('The first {count} are listed.', {
					count: found.text.length.toLocaleString(language.intl)
				})}
			{/if}
		{/if}
	</p>
	{#if listed.length}
		<PlaceList
			label={tr('Strings')}
			count={listed.length}
			bind:current
			onpick={(i: number) => editor.choose(found.at[listed[i]!]!, found.length[listed[i]!])}
			item={(i: number) => ({
				place: showOffset(found.at[listed[i]!]!, decimal),
				text: found.text[listed[i]!]!,
				tag: found.kind[listed[i]!] ? stringKinds[found.kind[listed[i]!]!] : undefined
			})}
		/>
	{/if}
	<div class="actions">
		{#if stale}<Button icon="refresh-cw" onclick={look}>{tr('Check again')}</Button>{/if}
		<Button icon="download" disabled={!listed.length} onclick={save}>{tr('Save as text')}</Button>
	</div>
{:else if !scan.task.busy}
	<div class="actions"><Button icon="refresh-cw" onclick={look}>{tr('Check again')}</Button></div>
{/if}
