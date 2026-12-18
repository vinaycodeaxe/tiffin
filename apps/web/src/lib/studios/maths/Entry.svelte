<script lang="ts">
	let {
		label,
		value = $bindable(),
		placeholder,
		inputmode = 'text',
		id
	}: {
		label: string;
		value: string;
		placeholder?: string;
		inputmode?: 'text' | 'decimal' | 'numeric';
		id?: string;
	} = $props();
</script>

<label>
	{label}
	<input
		dir="ltr"
		class="input mono"
		{id}
		{inputmode}
		{placeholder}
		autocomplete="off"
		spellcheck="false"
		bind:value
	/>
</label>
