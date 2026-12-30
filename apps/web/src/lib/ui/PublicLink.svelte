<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { publicUrl, type PublicTaskPath } from '#lib/site.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from './Button.svelte';

	interface Props {
		path: PublicTaskPath;
		/** The current settings, as writeSettings() makes them. */
		settings?: string;
		afterResult?: boolean;
	}
	let { path, settings = '', afterResult = false }: Props = $props();
	const tool = $derived(!path.startsWith('/recipes/'));
	const label = $derived.by(() => {
		if (settings) return tr('Copy link with settings');
		if (afterResult) return tool ? tr('Copy public tool link') : tr('Copy public recipe link');
		return tool ? tr('Copy tool link') : tr('Copy recipe link');
	});

	async function copy() {
		// After the #, so that they never reach the server.
		const url = publicUrl(path) + (settings && `#${settings}`);
		try {
			await navigator.clipboard.writeText(url);
			toasts.show({
				kind: 'success',
				title: tool ? 'Tool link copied' : 'Link copied',
				body: !settings
					? 'No files or settings included.'
					: tool
						? 'It opens the tool with these settings. Files and typed text are not included.'
						: 'It opens the recipe with these settings. Files are not included.'
			});
		} catch {
			toasts.show({ kind: 'info', title: "Couldn't copy. Copy this link manually:", body: url }, 0);
		}
	}
</script>

<Button
	size={afterResult ? 'sm' : 'md'}
	variant={afterResult ? 'secondary' : 'ghost'}
	icon="link"
	aria-label={label}
	title={settings
		? undefined
		: tool
			? tr('Copy tool link without files or settings')
			: tr('No files or settings included.')}
	onclick={copy}
>
	{label}
</Button>
