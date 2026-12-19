<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { readIco } from '@tiffin/tools/lib/favicon';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { previewUrl } from '#lib/studios/applicants/pdf.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { entries }: { entries: TFile[] } = $props();
	let index = $state(0);

	// Read the actual ZIP inputs, not another rendering of the logo or the swatch card.
	const palettes = $derived(entries.filter((file) => file.name.endsWith('-palette.json')));

	async function preview(palette: TFile) {
		const folder = palette.name.slice(0, palette.name.lastIndexOf('/') + 1);
		const ico = entries.find((f) => f.name === folder + 'favicon.ico');
		const app = entries.find((f) => f.name === folder + 'icon-192.png');
		if (!ico || !app) throw new Error("Couldn't open the logo image.");
		const directory = readIco(new Uint8Array(await ico.blob.arrayBuffer()));
		const icons = [16, 32].map((size) => {
			const image = directory.find((entry) => entry.png && entry.width === size);
			if (!image) throw new Error("Couldn't open the logo image.");
			return {
				size,
				name: ico.name,
				blob: ico.blob.slice(image.offset, image.offset + image.size, 'image/png')
			};
		});
		const { colors, source } = JSON.parse(await palette.blob.text()) as {
			colors: { hex: string }[];
			source: string;
		};
		return { icons, app, source, colours: colors.map((c) => c.hex) };
	}

	const selected = $derived(preview(palettes[index]!));
</script>

<section aria-label={tr('Output preview')}>
	{#if palettes.length > 1}
		<select class="input" aria-label={tr('Files in ZIP')} bind:value={index}>
			{#each palettes as palette, i (palette.name)}
				<option value={i}>{palette.name}</option>
			{/each}
		</select>
	{/if}
	{#await selected}
		<p role="status">{tr('Finding colours…')}</p>
	{:then { icons, app, source, colours }}
		<div class="art">
			{#each icons as icon (icon.size)}
				<figure>
					<img
						{@attach previewUrl(icon.blob)}
						width={icon.size}
						height={icon.size}
						alt="{icon.name} · {icon.size} px"
					/>
					<figcaption dir="ltr">{icon.size} px</figcaption>
				</figure>
			{/each}
			<figure>
				<img {@attach previewUrl(app.blob)} width="64" height="64" alt={app.name} />
				<figcaption dir="ltr">{app.name}</figcaption>
			</figure>
		</div>
		<div class="title">
			<strong>{tr('Colour palette')} · <bdi>{source}</bdi></strong>
			<CopyButton text={colours.join(', ')} label={tr('Copy HEX list')} />
		</div>
		<ul aria-label={tr('Dominant colours')}>
			{#each colours as hex (hex)}
				<li class="mono" dir="ltr"><span style:background={hex}></span>{hex}</li>
			{/each}
		</ul>
	{:catch}
		<p role="alert">{tr("Couldn't open the logo image.")}</p>
	{/await}
</section>

<style>
	section {
		display: grid;
		gap: var(--s-2);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	select {
		min-width: 0;
		max-width: 100%;
	}
	.art,
	.title {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.art {
		justify-content: space-evenly;
		border-radius: var(--r-tile);
		background: var(--tile);
		padding-block: var(--s-2);
	}
	figure {
		margin: 0;
		display: grid;
		grid-template-rows: 64px auto;
		place-items: center;
		gap: 5px;
		color: var(--muted);
		font-size: var(--fs-12);
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(64px, 1fr));
		list-style: none;
		margin: 0;
		padding: 0;
		gap: 8px;
		text-align: center;
		font-size: var(--fs-12);
	}
	li span {
		display: block;
		height: 24px;
		border-radius: 7px;
		margin-bottom: 3px;
		box-shadow: inset 0 0 0 1px var(--line);
	}
</style>
