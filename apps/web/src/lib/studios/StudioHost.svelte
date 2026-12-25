<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import type { TFile, ToolMeta } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import type { StudioComponent } from './loaders';

	let { tool }: { tool: ToolMeta } = $props();

	let Studio = $state<StudioComponent | null>(null);
	let files = $state.raw<TFile[]>([]);
	let failed = $state(false);

	function takeFiles() {
		const picked = files;
		files = [];
		return picked;
	}

	onMount(async () => {
		files = ui.takeTemporary(tool.id);
		if (!files.length && !tool.temporary && ui.handoff.length) {
			files = shelf.get(ui.handoff);
			ui.handoff = [];
		}
		try {
			const { loaders } = await import('./loaders');
			const found = await loaders[tool.ui ?? '']?.();
			if (found) Studio = found.default;
			else failed = true;
		} catch {
			failed = true;
		}
	});
</script>

{#if Studio}
	<Studio
		{tool}
		{files}
		{takeFiles}
		mode={tool.mode}
		accept={tool.accepts}
		maxFiles={tool.maxFiles}
	/>
{:else if failed}
	<div class="card state" role="alert">
		<Icon name="triangle-exclamation-point" size={24} />
		<p>
			{tr("This studio couldn't load. Try again online, or download the tool code here:")}
			<a href={link('/settings')}>{tr('Settings & offline')}</a>
		</p>
	</div>
{:else}
	<div
		class="card state skeleton"
		aria-busy="true"
		aria-label={tr('Loading {title}', { title: tr(tool.title) })}
	>
		<span></span><span></span><span></span>
	</div>
{/if}

<style>
	.state {
		padding: var(--s-6);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-3);
		text-align: center;
		color: var(--muted);
	}
	.skeleton {
		min-height: 360px;
		align-items: stretch;
		justify-content: flex-start;
	}
	.skeleton span {
		display: block;
		height: 44px;
		border-radius: var(--r-input);
		background: linear-gradient(90deg, var(--tile) 0%, var(--tile-hover) 50%, var(--tile) 100%);
		background-size: 200% 100%;
		animation: shimmer 1.4s linear infinite;
	}
	.skeleton span:nth-child(2) {
		height: 180px;
	}
	.skeleton span:nth-child(3) {
		width: 40%;
	}
	@keyframes shimmer {
		to {
			background-position: -200% 0;
		}
	}
</style>
