<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { readMetadata, type ExifSummary } from '@tiffin/tools/lib/exif';
	import Icon from '#lib/ui/Icon.svelte';

	let { files }: { files: TFile[] } = $props();

	let rows = $state<{ name: string; info: ExifSummary }[]>([]);
	$effect(() => {
		const list = files.slice(0, 8);
		let stale = false;
		void (async () => {
			const read: typeof rows = [];
			// One whole photo in memory at a time: phones put a second location after the picture.
			for (const { name, blob } of list) {
				read.push({ name, info: readMetadata(new Uint8Array(await blob.arrayBuffer())) });
				if (stale) return;
				rows = [...read];
			}
		})();
		return () => {
			stale = true;
		};
	});

	const fmt = (n: number, pos: string, neg: string) =>
		`${Math.abs(n).toFixed(4)}° ${n >= 0 ? pos : neg}`;
</script>

<section class="card assist" aria-label={tr('Metadata found')}>
	<h2 class="eyebrow">{tr('What these photos reveal')}</h2>
	<ul>
		{#each rows as r, n (n)}
			{@const i = r.info}
			<li>
				<strong class="name" title={r.name}><bdi>{r.name}</bdi></strong>
				<div class="facts">
					{#if i.gps}
						<span class="fact danger">
							<Icon name="map-pin-off" size={14} />
							{tr('Location {value}, {value2}', {
								value: fmt(i.gps.lat, 'N', 'S'),
								value2: fmt(i.gps.lon, 'E', 'W')
							})}
						</span>
					{/if}
					{#if i.camera}<span class="fact">
							<Icon name="scan-face" size={14} />
							{i.camera}
						</span>{/if}
					{#if i.serial}<span class="fact warn">
							{tr('Serial {serial}', { serial: i.serial })}
						</span>{/if}
					{#if i.date}<span class="fact">{tr('Taken {date}', { date: i.date })}</span>{/if}
					{#if i.software}<span class="fact">{i.software}</span>{/if}
					{#if i.xmp}<span class="fact">{tr('XMP data')}</span>{/if}
					{#if i.iptc}<span class="fact">{tr('IPTC data')}</span>{/if}
					{#if i.after}<span class="fact warn">
							{tr('Data after the picture')} · <bdi>{formatBytes(i.after)}</bdi>
						</span>{/if}
					{#if i.textChunks.length}<span class="fact">
							{tr('Text: {value}', { value: i.textChunks.join(', ') })}
						</span>{/if}
					{#if !i.gps && !i.camera && !i.date && !i.software && !i.xmp && !i.iptc && !i.after && !i.textChunks.length}
						<span class="fact ok">
							<Icon name="check" size={14} />
							{tr('Nothing personal found')}
						</span>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
	{#if files.length > 8}<p class="muted small">
			{tr('Showing 8 of {count}. All files will be cleaned.', { count: files.length })}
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
		gap: 10px;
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
	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.fact {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 9px;
		border-radius: 8px;
		background: var(--tile);
		font-size: var(--fs-12);
		font-family: var(--font-mono);
		color: var(--muted);
	}
	.danger {
		color: var(--danger);
		background: var(--danger-soft);
	}
	.warn {
		color: var(--warning);
	}
	.ok {
		color: var(--success);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
