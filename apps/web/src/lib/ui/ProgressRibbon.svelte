<script lang="ts">
	/**
	 * Progress bar with backward-moving ribbing, which research found makes waits feel ~11% shorter
	 * (Harrison et al., CHI 2010). Honest: it always reflects real progress.
	 */
	let {
		value = 0,
		active = true,
		label = 'Progress'
	}: { value?: number; active?: boolean; label?: string } = $props();
	const pct = $derived(Math.round(Math.max(0, Math.min(1, value)) * 100));
</script>

<div
	class="track"
	role="progressbar"
	aria-label={label}
	aria-valuemin="0"
	aria-valuemax="100"
	aria-valuenow={pct}
>
	<div class="fill" class:active style:width="{Math.max(pct, active ? 3 : 0)}%"></div>
</div>

<style>
	.track {
		height: 10px;
		border-radius: 999px;
		background: var(--tile);
		border: 1px solid var(--line);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		border-radius: 999px;
		background: var(--accent);
		transition: width 320ms var(--ease);
	}
	.fill.active {
		background-image: repeating-linear-gradient(
			-45deg,
			transparent 0 8px,
			rgb(0 0 0 / 0.16) 8px 16px
		);
		background-size: 22.6px 22.6px;
		animation: ribs 900ms linear infinite;
	}
	@keyframes ribs {
		/* Moves backwards (right → left) relative to progress. */
		from {
			background-position: 0 0;
		}
		to {
			background-position: -22.6px 0;
		}
	}
	:global([data-calm='true']) .fill.active {
		animation: none;
	}
</style>
