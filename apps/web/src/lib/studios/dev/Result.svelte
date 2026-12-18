<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { label, text }: { label: string; text: string } = $props();
</script>

<div class="tile">
	<div class="row between">
		<strong>{label}</strong>
		<CopyButton {text} label={tr('Copy {label}', { label: label.toLowerCase() })} />
	</div>
	<code dir="auto">{text}</code>
</div>

<style>
	code {
		display: block;
		margin-top: var(--s-2);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
		user-select: all;
	}
</style>
