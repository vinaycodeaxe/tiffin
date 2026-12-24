<script lang="ts">
	import type { Snippet } from 'svelte';
	let {
		children,
		single = false,
		aside = false
	}: {
		children: Snippet;
		/** One column, until there's something to put beside the input. */
		single?: boolean;
		/** A narrow first column, for a list that chooses what the second one shows. */
		aside?: boolean;
	} = $props();
</script>

<div class="data-desk" class:single class:aside>
	{@render children()}
</div>

<style>
	.data-desk {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		overflow-wrap: anywhere;
	}
	@media (min-width: 900px) {
		.data-desk:not(.single) {
			grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		}
		.data-desk.aside:not(.single) {
			grid-template-columns: 17rem minmax(0, 1fr);
		}
	}
	.data-desk :global {
		.pane {
			display: flex;
			flex-direction: column;
			min-width: 0;
			gap: var(--s-4);
			padding: clamp(var(--s-3), 3vw, var(--s-5));
		}
		h2 {
			font-size: var(--fs-20);
		}
		h3 {
			font-size: var(--fs-16);
		}
		label {
			display: grid;
			gap: var(--s-1);
			min-width: 0;
			font-weight: 600;
			font-size: var(--fs-14);
		}
		.input {
			min-width: 0;
			font-size: var(--fs-16);
			font-weight: 400;
		}
		.check {
			display: flex;
			align-items: center;
			gap: var(--s-2);
			min-height: 44px;
			font-weight: 400;
			cursor: pointer;
		}
		.check input {
			flex: none;
			width: 22px;
			height: 22px;
			margin: 0;
			accent-color: var(--accent);
		}
		.warning {
			color: var(--warning);
		}
		.fields {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
			gap: var(--s-3);
		}
		.actions {
			display: flex;
			align-items: center;
			flex-wrap: wrap;
			gap: var(--s-2);
		}
		.hint,
		[role='alert'] {
			font-size: var(--fs-14);
		}
		[role='alert'] {
			color: var(--danger);
		}
		.answer {
			font-size: clamp(var(--fs-24), 4vw, var(--fs-32));
			font-weight: 700;
			letter-spacing: -0.02em;
			color: var(--accent);
		}
		.facts {
			margin: 0;
		}
		.facts div {
			display: flex;
			flex-wrap: wrap;
			justify-content: space-between;
			align-items: baseline;
			gap: var(--s-2);
			border-top: 1px solid var(--line);
			padding: var(--s-2) 0;
		}
		dt {
			font-size: var(--fs-14);
			color: var(--muted);
		}
		dd {
			margin: 0;
			font-weight: 600;
			font-variant-numeric: tabular-nums;
		}
		.scroll {
			overflow: auto;
			max-height: 26rem;
			border: 1px solid var(--line);
			border-radius: var(--r-input);
		}
		.scroll table {
			border-collapse: collapse;
			width: 100%;
			font-size: var(--fs-14);
			font-variant-numeric: tabular-nums;
			text-align: start;
		}
		.scroll th,
		.scroll td {
			text-align: inherit;
			border-bottom: 1px solid var(--line);
			padding: var(--s-2) var(--s-3);
			vertical-align: top;
		}
		.scroll thead {
			position: sticky;
			top: 0;
			background: var(--tile);
		}
		.scroll .num {
			text-align: end;
			white-space: nowrap;
		}
		tfoot,
		.total {
			font-weight: 700;
			background: var(--primary-soft);
		}
		summary {
			padding: var(--s-2) 0;
			min-height: 44px;
			cursor: pointer;
			font-weight: 600;
		}
		@media (max-width: 480px) {
			.scroll th,
			.scroll td {
				padding-inline: var(--s-1);
			}
		}
	}
	@media print {
		.data-desk {
			display: block;
		}
		.data-desk :global(.scroll) {
			max-height: none;
			overflow: visible;
		}
		.data-desk :global(.pane) {
			break-inside: auto;
		}
	}
</style>
