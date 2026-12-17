<script lang="ts">
	import type { Lang } from '@tiffin/tools/lib/format';
	import { staticPreview } from '@tiffin/tools/lib/static-preview';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { preview } from './preview';

	let { input, lang }: { input: string; lang: Lang } = $props();
	const examples = {
		html: '<h1>Lunch menu</h1>\n<p>Rice &amp; lentils</p>\n<strong>Served at noon</strong>',
		css: '.menu {\n  color: #143348;\n  background-color: #eff;\n  border-color: #63b7a1;\n}',
		json: '{"dish": "Rice & lentils", "servings": 2, "available": true}'
	};
	let source = $state<'input' | keyof typeof examples>('input');
	const result = $derived(
		preview(() =>
			source === 'input' ? staticPreview(lang, input) : staticPreview(source, examples[source])
		)
	);
</script>

<Segmented
	label="Preview source"
	bind:value={source}
	size="sm"
	options={[
		{ value: 'input', label: 'Editor input' },
		{ value: 'html', label: 'HTML example' },
		{ value: 'css', label: 'CSS example' },
		{ value: 'json', label: 'JSON example' }
	]}
/>
<p class="muted">
	Plain HTML blocks, hex colour swatches or flat JSON. Other languages display as source text. No
	scripts, stylesheets or links run or load. Examples do not change your input.
</p>
{#if source !== 'input'}
	<pre aria-label="Example source">{examples[source]}</pre>
{/if}
<div class="preview" role="region" aria-label="Static preview">
	{#if result.ok}
		{#each result.value as block, i (i)}
			{#if block.kind === 'swatch'}
				<div class="swatch">
					<span style:background-color={block.hex}></span>
					{block.label}
					<code>{block.hex}</code>
				</div>
			{:else if block.kind === 'value'}
				<p><strong>{block.label}</strong> <code>{block.text}</code></p>
			{:else if block.kind === 'code'}
				<pre>{block.text}</pre>
			{:else}
				<p class:heading={block.kind === 'heading'} class:bold={block.kind === 'strong'}>
					{block.text}
				</p>
			{/if}
		{/each}
	{:else}
		<p role="alert">{result.error}</p>
	{/if}
</div>

<style>
	.muted {
		font-size: var(--fs-14);
	}
	.preview {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: var(--s-4);
		background: var(--tile);
		border-radius: var(--r-input);
		overflow-wrap: anywhere;
	}
	pre {
		margin: 0;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.heading {
		font-size: var(--fs-24);
	}
	.heading,
	.bold {
		font-weight: 700;
	}
	.swatch {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.swatch span {
		width: 44px;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
	}
	[role='alert'] {
		color: var(--danger);
	}
</style>
