<script lang="ts">
	let {
		label,
		value = $bindable(),
		kind = 'decimal',
		placeholder,
		limit = 32
	}: {
		label: string;
		value: string;
		kind?: 'decimal' | 'numeric' | 'text' | 'date' | 'notes';
		placeholder?: string;
		limit?: number;
	} = $props();
</script>

<label>
	{label}
	{#if kind === 'notes'}
		<textarea
			dir="auto"
			class="input"
			rows="3"
			maxlength={limit}
			autocomplete="off"
			spellcheck="false"
			{placeholder}
			bind:value></textarea>
	{:else if kind === 'date'}
		<input class="input" type="date" autocomplete="off" bind:value />
	{:else}
		<input
			class="input"
			class:mono={kind !== 'text'}
			dir={kind === 'text' ? 'auto' : undefined}
			inputmode={kind}
			autocomplete="off"
			spellcheck="false"
			maxlength={limit}
			{placeholder}
			bind:value
		/>
	{/if}
</label>
