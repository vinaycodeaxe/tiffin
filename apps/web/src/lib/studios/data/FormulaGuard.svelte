<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';

	let { checked = $bindable() }: { checked: boolean } = $props();
	const hintId = $props.id();
</script>

<!-- The same words wherever a CSV is saved. safeCell() in lib/formula-guard.ts does what they say. -->
<div>
	<label class="check">
		<input type="checkbox" bind:checked aria-describedby={hintId} />
		{tr('Guard against spreadsheet formulas')}
	</label>
	<p id={hintId} class="hint muted">
		{tr(
			'In the CSV, text that starts with =, +, - or @ gets an apostrophe in front, so Excel doesn’t run it as a formula. Plain numbers stay as they are, and so do phone numbers with spaces.'
		)}
	</p>
</div>
