<script lang="ts">
	import Button from '#lib/ui/Button.svelte';

	/** A button that shows what can be added, by name. */
	let {
		label,
		options,
		disabled = false,
		onadd
	}: {
		label: string;
		options: { id: string; name: string; lang?: string }[];
		disabled?: boolean;
		onadd: (id: string) => void;
	} = $props();
	const uid = $props.id();
	let open = $state(false);
</script>

<div class="add">
	<Button
		icon="plus"
		{disabled}
		aria-expanded={open}
		aria-controls="{uid}-options"
		onclick={() => (open = !open)}
	>
		{label}
	</Button>
	<div
		class="options"
		id="{uid}-options"
		role="group"
		aria-label={label}
		hidden={!open || disabled}
	>
		{#each options as option (option.id)}
			<Button
				size="sm"
				onclick={() => {
					open = false;
					onadd(option.id);
				}}
			>
				<span lang={option.lang}>{option.name}</span>
			</Button>
		{/each}
	</div>
</div>

<style>
	.add {
		display: grid;
		justify-items: start;
		gap: var(--s-2);
	}
	.options {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.options[hidden] {
		display: none;
	}
</style>
