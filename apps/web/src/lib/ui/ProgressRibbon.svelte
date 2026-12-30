<script lang="ts">
	/**
	 * Progress bar with backward-moving ribbing, which research found makes waits feel ~11% shorter
	 * (Harrison et al., CHI 2010). Honest: it always reflects real progress.
	 */
	interface Props {
		value?: number;
		active?: boolean;
		label?: string;
		/** What it says besides the percentage. */
		text?: string;
		/** A part for each step. `value` is about the active one. `size`: how many steps are in it. */
		parts?: { share: number; active: boolean; size?: number }[];
		/** For what comes before the work, such as a download. */
		first?: boolean;
	}
	let {
		value = 0,
		active = true,
		label = 'Progress',
		text,
		parts,
		first = false
	}: Props = $props();
	const pct = $derived(Math.round(Math.max(0, Math.min(1, value)) * 100));
</script>

<div
	class="track"
	class:first
	role="progressbar"
	aria-label={label}
	aria-valuemin="0"
	aria-valuemax="100"
	aria-valuenow={pct}
	aria-valuetext={text}
>
	{#each parts ?? [{ share: value, active, size: 1 }] as part, i (i)}
		<div class="part" style:flex-grow={part.size}>
			<div
				class="fill"
				class:active={part.active}
				style:width="{Math.max(0, Math.min(1, part.share)) * 100}%"
			></div>
		</div>
	{/each}
</div>

<style>
	.track {
		--ribs: rgb(0 0 0 / 0.16);
		display: flex;
		gap: 4px;
		height: var(--bar, 10px);
	}
	:global([data-theme='light']) .track {
		--ribs: rgb(255 255 255 / 0.22);
	}
	.part {
		flex: 1;
		min-inline-size: 0;
		border-radius: 3px;
		background: var(--tile);
		border: 1px solid var(--line);
		overflow: hidden;
	}
	.part:first-child {
		border-start-start-radius: 999px;
		border-end-start-radius: 999px;
	}
	.part:last-child {
		border-start-end-radius: 999px;
		border-end-end-radius: 999px;
	}
	.fill {
		height: 100%;
		background: var(--accent);
		transition: width 320ms var(--ease);
	}
	.first .fill {
		background-color: var(--local);
	}
	.fill.active {
		min-inline-size: 6px;
		background-image: repeating-linear-gradient(-45deg, transparent 0 8px, var(--ribs) 8px 16px);
		background-size: 22.6px 22.6px;
		animation: ribs 900ms linear infinite;
	}
	@keyframes ribs {
		/* Moves backwards relative to progress. */
		from {
			background-position: 0 0;
		}
		to {
			background-position: -22.6px 0;
		}
	}
	.fill.active:dir(rtl) {
		animation-direction: reverse;
	}
	:global([data-calm='true']) .fill.active {
		animation: none;
	}
	@media (forced-colors: active) {
		.fill {
			background-color: Highlight;
			forced-color-adjust: none;
		}
	}
</style>
