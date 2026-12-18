<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	let { items }: { items: [string, string][] } = $props();
</script>

<dl class="facts">
	{#each items as [label, text] (label)}
		<div>
			<dt>{tr(label)}</dt>
			<dd>{text}</dd>
		</div>
	{/each}
</dl>
