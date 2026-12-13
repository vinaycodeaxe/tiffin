<script lang="ts">
	/** The Tiffin mark: three stacked tiers with a lime lid — recipes, sealed, portable. */
	let { size = 28, animated = false }: { size?: number; animated?: boolean } = $props();
</script>

<svg class:animated width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
	<rect class="lid" x="9" y="3" width="14" height="4" rx="2" fill="var(--accent, #c6f432)" />
	<rect
		class="t1"
		x="5"
		y="8.5"
		width="22"
		height="6"
		rx="2.5"
		stroke="currentColor"
		stroke-width="2"
	/>
	<rect
		class="t2"
		x="5"
		y="16"
		width="22"
		height="6"
		rx="2.5"
		stroke="currentColor"
		stroke-width="2"
	/>
	<rect
		class="t3"
		x="5"
		y="23.5"
		width="22"
		height="6"
		rx="2.5"
		stroke="currentColor"
		stroke-width="2"
	/>
	<path
		d="M3 11.5h2M27 11.5h2M3 26.5h2M27 26.5h2"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
	/>
</svg>

<style>
	.animated .lid {
		animation: lid 2.4s var(--ease-spring) infinite;
		transform-origin: 16px 5px;
	}
	.animated .t1 {
		animation: tier 2.4s var(--ease) infinite;
	}
	.animated .t2 {
		animation: tier 2.4s var(--ease) 0.12s infinite;
	}
	.animated .t3 {
		animation: tier 2.4s var(--ease) 0.24s infinite;
	}
	@keyframes lid {
		0%,
		60%,
		100% {
			transform: translateY(0);
		}
		70% {
			transform: translateY(-2px);
		}
	}
	@keyframes tier {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.55;
		}
	}
</style>
