<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	/** Lines for a terminal or a file. Long ones scroll, as they'd be hard to read when broken. */
	let { text, name }: { text: string; name: string } = $props();
</script>

<div class="code tile">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<pre dir="ltr" role="region" tabindex="0" aria-label={name}><code>{text}</code></pre>
	<CopyButton {text} ariaLabel={tr('Copy {label}', { label: name })} />
</div>

<style>
	.code {
		display: flex;
		flex-wrap: wrap;
		align-items: start;
		gap: var(--s-2) var(--s-3);
		min-width: 0;
	}
	pre {
		flex: 1 1 260px;
		min-width: 0;
		max-height: 60vh;
		margin: 0;
		padding: 4px;
		overflow: auto;
		font: var(--fs-14) / 1.6 var(--font-mono);
	}
</style>
