<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { goneMessage } from '@tiffin/tools/lib/gone';
	import {
		STRING_LENGTH,
		stringKinds,
		wholeText,
		type Strings
	} from '@tiffin/tools/lib/hex-strings';
	import Button from '#lib/ui/Button.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { Scan, type HexEditor } from './editor.svelte.js';
	import { keepFresh } from './fresh.svelte.js';
	import { showOffset } from './offsets';
	import PlaceList from './PlaceList.svelte';

	interface Props {
		editor: HexEditor;
		decimal: boolean;
		/** With the file as it was then, for what the list leaves out of a long text. */
		scan: Scan<Strings & { blob: Blob }>;
		/** The fewest letters a text has. */
		least: number;
		filter: string;
		onsave: (text: BlobPart[]) => void;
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
	/** Texts of which the list has only the start, and those of them that have what's looked for anywhere. */
	const long = $derived(
		found ? [...found.text.keys()].filter((i) => found.text[i]!.length === STRING_LENGTH) : []
	);
	const further = new Scan<Set<number>>();
	const listed = $derived.by(() => {
		if (!found) return [];
		const wanted = filter.trim().toLowerCase();
		const all = [...found.text.keys()];
		return wanted
			? all.filter((i) => found.text[i]!.toLowerCase().includes(wanted) || further.result?.has(i))
			: all;
	});
	$effect(() => {
		const [text, all, those] = [filter.trim(), found, long];
		if (!text || !all || !those.length) return;
		const query = { kind: 'text', text, matchCase: false } as const;
		const timer = setTimeout(() => {
			void further.run(uiLabel('Searching…'), scan.version, async (worker) => {
				const having: number[] = [];
				for (const i of those) {
					const blob = all.blob.slice(all.at[i], all.at[i]! + all.length[i]!);
					if (await worker.run('next', { blob, query, start: 0, back: false })) having.push(i);
				}
				return new Set(having);
			});
		}, 300);
		return () => {
			clearTimeout(timer);
			further.clear();
		};
	});

	function look() {
		const blob = editor.doc.blob();
		current = -1;
		void scan.run(uiLabel('Looking for text…'), editor.version, async (worker, progress) => ({
			...(await worker.run('strings', { blob, least }, { progress })),
			blob
		}));
	}
	keepFresh(
		() => editor,
		() => scan,
		look
	);
	async function save() {
		const all = found!;
		const rows = listed.map(async (i, row) => [
			`${row ? '\n' : ''}${showOffset(all.at[i]!, decimal)}\t${stringKinds[all.kind[i]!]}\t`,
			await wholeText(all.blob, all, i)
		]);
		try {
			onsave((await Promise.all(rows)).flat());
		} catch {
			scan.task.error = goneMessage;
		}
	}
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
	<TaskStatus task={further.task} oncancel={further.cancel} />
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
