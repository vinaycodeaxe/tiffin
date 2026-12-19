<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { publicUrl, type PublicTaskPath } from '#lib/site.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from './Button.svelte';

	let { path, afterResult = false }: { path: PublicTaskPath; afterResult?: boolean } = $props();
	const tool = $derived(!path.startsWith('/recipes/'));
	const label = $derived.by(() => {
		if (afterResult) return tool ? tr('Copy public tool link') : tr('Copy public recipe link');
		return tool ? tr('Copy tool link') : tr('Copy recipe link');
	});

	async function copy() {
		const url = publicUrl(path);
		try {
			await navigator.clipboard.writeText(url);
			toasts.show({
				kind: 'success',
				title: tool ? 'Tool link copied' : 'Link copied',
				body: 'No files or settings included.'
			});
		} catch {
			toasts.show({ kind: 'info', title: "Couldn't copy. Copy this link manually:", body: url }, 0);
		}
	}
</script>

<Button
	size={tool || afterResult ? 'sm' : 'md'}
	variant={afterResult ? 'secondary' : 'ghost'}
	icon="link"
	aria-label={label}
	title={tool
		? tr('Copy tool link without files or settings')
		: tr('No files or settings included.')}
	onclick={copy}
>
	<span class:compact={tool && !afterResult}>{label}</span>
</Button>

<style>
	@media (max-width: 559px) {
		.compact {
			display: none;
		}
	}
</style>
