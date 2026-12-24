<script lang="ts">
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
	type Row = { name: string; findings: Finding[] | null; note?: UiMessage };
	let rows = $state<Row[]>([]);
	let error = $state<UiMessage | null>(null);
	let retries = $state(0);

	const RISKY = /GPS|Author|edited|Company|Manager|serial|Comment/i;

	$effect(() => {
		void retries;
		const list = files.slice(0, SHOW);
		let stale = false;
		void (async () => {
			const lib = await import('@tiffin/tools/lib/scrub').catch((e: unknown) => {
				if (!stale) error = loadError(e);
			});
			if (!lib || stale) return;
			error = null;
			const next: Row[] = [];
			for (const f of list) {
				if (f.blob.size > MAX_BYTES) {
					next.push({
						name: f.name,
						findings: null,
						note: 'Large file — it will be checked when you run.'
					});
					continue;
				}
				try {
					const bytes = new Uint8Array(await f.blob.arrayBuffer());
					next.push({ name: f.name, findings: await lib.inspectBytes(bytes, f.type, f.name) });
				} catch (e) {
					next.push({ name: f.name, findings: null, note: messageDetail(e) });
				}
			}
			if (!stale) rows = next;
		})();
		return () => {
			stale = true;
		};
	});
</script>

<section class="card assist" aria-label={tr('Hidden metadata found')}>
	<h2 class="eyebrow">{tr('What these files reveal')}</h2>
	<LoadFailed bind:error onretry={() => retries++} />
	<ul>
		{#each rows as r, i (i)}
			<li>
				<strong class="name" title={r.name}>{r.name}</strong>
				{#if r.findings === null}
					<p class="muted small">{tr(r.note)}</p>
				{:else if r.findings.length}
					<dl>
						{#each r.findings as f, j (j)}
							<div class:risky={RISKY.test(f.label)}>
								<dt>{tr(f.label)}</dt>
								<dd>{f.value}</dd>
							</div>
						{/each}
					</dl>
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
</style>
