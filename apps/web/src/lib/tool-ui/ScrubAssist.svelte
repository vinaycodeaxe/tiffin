<script lang="ts">
	import { untrack } from 'svelte';
	import { messageDetail, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { AssistProps } from './assist';
	import type { Finding } from '@tiffin/tools/lib/scrub';
	import { loadError } from '#lib/offline.js';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';

	let { files }: AssistProps = $props();

	const SHOW = 8;
	const MAX_BYTES = 60 * 1024 * 1024;
	type Row = {
		file: AssistProps['files'][number];
		findings: Finding[] | null;
		note?: UiMessage;
	};
	let rows = $state.raw<Row[]>([]);
	let error = $state<UiMessage | null>(null);
	let retries = $state(0);

	const RISKY = /GPS|Author|edited|Company|Manager|path|serial|Comment|people|history|signature/;
	/** A place, a folder of one's own, or an e-mail address. */
	const RISKY_VALUE = /GPS|[\\/](?:users|home|personal)[\\/]|documents and settings|@/i;
	/** What the file itself says stays as it is. */
	const shown = ({ value }: Finding) => (typeof value === 'string' ? value : tr(value));

	$effect(() => {
		void retries;
		const list = files.slice(0, SHOW);
		let stale = false;
		// Rows from the start: on phones the button is below them, and a press on it was lost if they came then.
		const known = untrack(() => rows);
		rows = list.map(
			(file) => known.find((row) => row.file === file) ?? { file, findings: null, note: 'Reading…' }
		);
		void (async () => {
			const lib = await import('@tiffin/tools/lib/scrub').catch((e: unknown) => {
				if (stale) return;
				error = loadError(e);
				rows = [];
			});
			if (!lib || stale) return;
			error = null;
			const next: Row[] = [];
			for (const file of list) {
				if (file.blob.size > MAX_BYTES) {
					next.push({
						file,
						findings: null,
						note: 'Large file — it will be checked when you run.'
					});
					continue;
				}
				try {
					const bytes = new Uint8Array(await file.blob.arrayBuffer());
					next.push({ file, findings: await lib.inspectBytes(bytes, file.type, file.name) });
				} catch (e) {
					next.push({ file, findings: null, note: messageDetail(e) });
				}
			}
			if (!stale) rows = next;
		})();
		return () => {
			stale = true;
		};
	});
</script>

{#snippet list(findings: Finding[])}
	{#if findings.length}
		<dl>
			{#each findings as f, i (i)}
				<div class:risky={RISKY.test(f.label) || RISKY_VALUE.test(shown(f))}>
					<dt>{tr(f.label)}</dt>
					<dd><bdi>{shown(f)}</bdi></dd>
				</div>
			{/each}
		</dl>
	{/if}
{/snippet}

<section class="card assist" aria-label={tr('Hidden metadata found')}>
	<h2 class="eyebrow">{tr('What these files reveal')}</h2>
	<LoadFailed bind:error onretry={() => retries++} />
	<ul>
		{#each rows as r, i (i)}
			<li>
				<strong class="name" title={r.file.name}><bdi>{r.file.name}</bdi></strong>
				{#if r.findings === null}
					<p class="muted small">{tr(r.note)}</p>
				{:else if r.findings.length}
					{@const stays = r.findings.filter((f) => f.stays)}
					{@render list(r.findings.filter((f) => !f.stays))}
					{#if stays.length}
						<p class="stays small">{tr('Stays in the file')}</p>
						{@render list(stays)}
					{/if}
				{:else}
					<p class="ok"><Icon name="check" size={14} /> {tr('Nothing hidden found')}</p>
				{/if}
			</li>
		{/each}
	</ul>
	{#if files.length > SHOW}<p class="muted small">
			{tr('Showing {SHOW} of {count}. All files will be cleaned.', { SHOW, count: files.length })}
		</p>{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--s-3);
	}
	li {
		display: grid;
		gap: 6px;
	}
	.name {
		font-size: var(--fs-14);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	dl {
		display: grid;
		gap: 4px;
		margin: 0;
	}
	dl div {
		display: grid;
		grid-template-columns: minmax(120px, 200px) minmax(0, 1fr);
		gap: 8px;
		padding: 4px 8px;
		border-radius: 8px;
		background: var(--tile);
		font-size: var(--fs-12);
	}
	dl div.risky {
		background: var(--danger-soft);
	}
	@media (max-width: 599px) {
		dl div {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
	}
	dt {
		color: var(--muted);
	}
	.risky dt {
		color: var(--danger);
	}
	dd {
		margin: 0;
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.ok {
		display: flex;
		gap: 6px;
		align-items: center;
		color: var(--success);
		font-size: var(--fs-12);
	}
	.small {
		font-size: var(--fs-12);
	}
	.stays {
		margin-block-start: 6px;
		font-weight: 600;
	}
</style>
