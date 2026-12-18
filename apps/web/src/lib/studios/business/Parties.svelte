<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Heading } from '@tiffin/tools/lib/business-docs';
	import Field from './Field.svelte';

	let {
		header = $bindable(),
		reference,
		from,
		to
	}: {
		header: Heading;
		reference: string;
		from: string;
		to: string;
	} = $props();
</script>

<div class="fields">
	<Field label={reference} kind="text" limit={60} bind:value={header.reference} />
	<Field label={tr('Date')} kind="date" bind:value={header.date} />
</div>
<Field
	label={from}
	kind="notes"
	placeholder={tr('Name and address')}
	limit={300}
	bind:value={header.from}
/>
<Field
	label={to}
	kind="notes"
	placeholder={tr('Name and address')}
	limit={300}
	bind:value={header.to}
/>
