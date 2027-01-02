<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';

	let {
		rows,
		columns,
		leaveOut,
		onchange
	}: {
		/** How many a spreadsheet hides. */
		rows: number;
		columns: number;
		leaveOut: boolean;
		onchange: (leaveOut: boolean) => void | Promise<void>;
	} = $props();

	/** What's ticked is what happens, also when the change was cancelled. */
	async function change(box: HTMLInputElement) {
		await onchange(box.checked);
		box.checked = leaveOut;
	}
</script>

{#if rows || columns}
	<label class="check">
		<input type="checkbox" checked={leaveOut} onchange={(e) => change(e.currentTarget)} />
		{tr('Leave out hidden rows ({rows}) and hidden columns ({columns})', {
			rows: rows.toLocaleString(language.intl),
			columns: columns.toLocaleString(language.intl)
		})}
	</label>
{/if}
