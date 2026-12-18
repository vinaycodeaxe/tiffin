<script lang="ts">
	import { messageDetail, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import {
		barcodeInputs,
		formatLabel,
		moduleScale,
		normalizeFormat,
		prepareValue,
		writeCode,
		type PreparedCode
	} from '@tiffin/tools/lib/barcode';
	import { assetUrl } from '#lib/paths.js';
	import type { AssistProps } from './assist';
	import Icon from '#lib/ui/Icon.svelte';

	let { files, params, text }: AssistProps = $props();

	const LIMIT = 12;
	type Item = PreparedCode & { url?: string; fail?: UiMessage };
	let items = $state<Item[]>([]);
	let total = $state(0);
	const label = $derived(formatLabel(normalizeFormat(String(params.format ?? 'Code128'))));

	function show(next: Item[]) {
		for (const it of items) if (it.url) URL.revokeObjectURL(it.url);
		items = next;
	}

	$effect(() => {
		const f = files[0];
		const typed = text;
		const p = $state.snapshot(params);
		if (!f) return;
		let stale = false;
		const timer = setTimeout(() => {
			void (async () => {
				const body = typed ?? (f.blob.size < 2_000_000 ? await f.blob.text() : '');
				const format = normalizeFormat(String(p.format ?? 'Code128'));
				const delimiter =
					f.type === 'text/csv' ? ',' : f.type === 'text/tab-separated-values' ? '\t' : undefined;
				const list = barcodeInputs(body, {
					perLine: p.source !== 'all',
					delimiter,
					header: p.header === true
				});
				const opts = {
					scale: moduleScale(format, String(p.size ?? 'medium')),
					text: p.text !== false,
					quietZone: p.quietZone !== false
				};
				const next: Item[] = [];
				for (const line of list.slice(0, LIMIT)) {
					const prep = prepareValue(line, format);
					if (prep.error) {
						next.push(prep);
						continue;
					}
					try {
						const code = await writeCode(prep.value, format, opts, assetUrl);
						next.push({ ...prep, url: URL.createObjectURL(code.png) });
					} catch (e) {
						next.push({ ...prep, fail: messageDetail(e) });
					}
					if (stale) break;
				}
				if (stale) {
					for (const it of next) if (it.url) URL.revokeObjectURL(it.url);
					return;
				}
				total = list.length;
				show(next);
			})();
		}, 250);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	onDestroy(() => show([]));
</script>

<section class="card assist" aria-label={tr('Barcode preview')}>
	<header>
		<h2 class="eyebrow">{tr('Preview')}</h2>
		<span class="muted small">
			{total > LIMIT
				? tr('First {LIMIT} of {total} codes', { LIMIT, total })
				: tr(total === 1 ? '{total} code' : '{total} codes', { total })}
		</span>
	</header>
	<ul class="codes">
		{#each items as it, i (i)}
			<li class:bad={!!(it.error || it.fail)}>
				{#if it.url}
					<img src={it.url} alt={tr('{label} for {value}', { label, value: it.value })} />
				{:else}
					<span class="x"><Icon name="triangle-exclamation-point" size={18} /></span>
				{/if}
				<span class="val mono">{it.value || it.input}</span>
				{#if it.error || it.fail}
					<span class="msg">{tr(it.fail ?? it.detail ?? it.error)}</span>
				{:else if it.note}
					<span class="note">{tr(it.detail ?? it.note)}</span>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
	}
	.small {
		font-size: var(--fs-12);
	}
	.codes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 12px;
	}
	li {
		display: grid;
		gap: 4px;
		justify-items: center;
		align-content: start;
		padding: 10px;
		border-radius: 12px;
		border: 1px solid var(--line);
		background: #fff;
		color: #111;
	}
	li.bad {
		background: var(--danger-soft);
		color: var(--text);
	}
	img {
		max-width: 100%;
		max-height: 140px;
		image-rendering: pixelated;
	}
	.x {
		color: var(--danger);
		min-height: 40px;
		display: grid;
		place-items: center;
	}
	.val {
		font-size: var(--fs-12);
		word-break: break-all;
		text-align: center;
	}
	.msg {
		font-size: var(--fs-12);
		color: var(--danger);
		text-align: center;
	}
	.note {
		font-size: var(--fs-12);
		color: #555;
		text-align: center;
	}
</style>
