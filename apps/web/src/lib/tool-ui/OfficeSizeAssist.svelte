<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatBytes, messageDetail, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { listOffice, partKind, type PartKind } from '@tiffin/tools/lib/office-package';
	import type { AssistProps } from './assist';

	let { files }: AssistProps = $props();

	const LABELS: [PartKind, string][] = [
		['pictures', uiLabel('Pictures')],
		['media', uiLabel('Video and audio')],
		['files', uiLabel('Embedded files')],
		['fonts', uiLabel('Embedded fonts')],
		['drawings', uiLabel('Drawings (EMF, WMF, SVG)')],
		['content', uiLabel('Text and layout')]
	];

	interface Contents {
		name: string;
		size: number;
		parts: { kind: PartKind; label: string; size: number; count: number }[];
		problem?: UiMessage;
	}
	let contents = $state<Contents[]>([]);

	async function read(file: TFile): Promise<Contents> {
		const bytes = new Uint8Array(await file.blob.arrayBuffer());
		const found = { name: file.name, size: bytes.length, parts: [] };
		try {
			const entries = listOffice(bytes, file.name);
			const parts = LABELS.map(([kind, label]) => {
				const own = entries.filter((e) => partKind(e.name) === kind);
				const size = own.reduce((sum, e) => sum + e.compressedSize, 0);
				return { kind, label, size, count: own.length };
			});
			return { ...found, parts: parts.filter((p) => p.size).sort((a, b) => b.size - a.size) };
		} catch (e) {
			return { ...found, problem: messageDetail(e) };
		}
	}

	$effect(() => {
		const wanted = files;
		let current = true;
		void (async () => {
			const list: Contents[] = [];
			for (const file of wanted) {
				list.push(await read(file));
				if (!current) return;
			}
			contents = list;
		})();
		return () => void (current = false);
	});

	const share = (part: number, whole: number) => Math.max(1, Math.round((part / whole) * 100));
</script>

<section class="card assist" aria-label={tr('What takes the space')}>
	<h2 class="eyebrow">{tr('What takes the space')}</h2>
	{#each contents as file, i (i)}
		<div class="file">
			{#if contents.length > 1}<h3><bdi>{file.name}</bdi></h3>{/if}
			{#if file.problem}
				<p class="note">{tr(file.problem)}</p>
			{:else}
				<dl>
					{#each file.parts as part (part.kind)}
						<div class="row" class:shrinks={part.kind === 'pictures'}>
							<dt>
								{part.kind === 'pictures'
									? tr('{label} ({count})', { label: tr(part.label), count: part.count })
									: tr(part.label)}
							</dt>
							<dd class="mono"><bdi>{formatBytes(part.size)}</bdi></dd>
							<span class="bar" aria-hidden="true">
								<span style:width="{share(part.size, file.size)}%"></span>
							</span>
						</div>
					{/each}
				</dl>
				{#if file.parts[0] && file.parts[0].kind !== 'pictures'}
					<p class="muted small">
						{tr('Pictures are the smaller part of this file, so it may not shrink much.')}
					</p>
				{/if}
			{/if}
		</div>
	{/each}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	.file {
		display: grid;
		gap: 8px;
	}
	h3 {
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	dl {
		margin: 0;
		display: grid;
		gap: 10px;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 4px 12px;
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		color: var(--muted);
	}
	.bar {
		grid-column: 1 / -1;
		height: 6px;
		border-radius: 999px;
		background: var(--tile-hover);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--line-strong);
	}
	.shrinks .bar span {
		background: var(--accent);
	}
	.note {
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
