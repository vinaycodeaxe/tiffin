<script lang="ts">
	let { items }: { items: [string, string][] } = $props();
</script>

<dl class="facts">
	{#each items as [label, text] (label)}
		<div>
			<dt>{label}</dt>
			<dd>{text}</dd>
		</div>
	{/each}
</dl>
