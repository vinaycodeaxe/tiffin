<script lang="ts">
	/** "Tiffin bot" mascot — used sparingly in empty states, errors and rare celebrations. */
	let {
		mood = 'happy',
		size = 96
	}: { mood?: 'happy' | 'thinking' | 'oops' | 'party'; size?: number } = $props();
</script>

<svg
	class="bot {mood}"
	width={size}
	height={size}
	viewBox="0 0 96 96"
	fill="none"
	aria-hidden="true"
>
	<ellipse cx="48" cy="88" rx="26" ry="4" fill="currentColor" opacity="0.08" />
	<g class="body">
		<rect x="30" y="10" width="36" height="8" rx="4" fill="var(--accent)" />
		<path d="M48 10V4" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" />
		<circle cx="48" cy="4" r="3" fill="var(--accent)" />
		<rect
			x="18"
			y="20"
			width="60"
			height="22"
			rx="8"
			fill="var(--tile)"
			stroke="currentColor"
			stroke-width="2.5"
		/>
		<rect
			x="18"
			y="45"
			width="60"
			height="18"
			rx="7"
			fill="var(--tile)"
			stroke="currentColor"
			stroke-width="2.5"
		/>
		<rect
			x="18"
			y="66"
			width="60"
			height="16"
			rx="7"
			fill="var(--tile)"
			stroke="currentColor"
			stroke-width="2.5"
		/>
		{#if mood === 'oops'}
			<path
				d="M34 28l6 6M40 28l-6 6M56 28l6 6M62 28l-6 6"
				stroke="currentColor"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
			<path
				d="M42 38c4-3 8-3 12 0"
				stroke="currentColor"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
		{:else if mood === 'thinking'}
			<circle cx="37" cy="30" r="3.5" fill="currentColor" />
			<circle cx="59" cy="30" r="3.5" fill="currentColor" />
			<path d="M42 37h12" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
		{:else}
			<path
				d="M33 30c2-3 6-3 8 0M55 30c2-3 6-3 8 0"
				stroke="currentColor"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
			<path
				d="M41 35c4 4 10 4 14 0"
				stroke="currentColor"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
		{/if}
		<path d="M10 52h8M78 52h8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
		<rect x="40" y="51" width="16" height="6" rx="3" fill="var(--local)" opacity="0.8" />
	</g>
	{#if mood === 'party'}
		<g class="confetti">
			<circle cx="14" cy="18" r="2.5" fill="var(--accent)" />
			<circle cx="84" cy="14" r="2.5" fill="var(--local)" />
			<rect
				x="80"
				y="30"
				width="5"
				height="5"
				rx="1"
				fill="var(--warning)"
				transform="rotate(20 82 32)"
			/>
			<rect
				x="8"
				y="34"
				width="5"
				height="5"
				rx="1"
				fill="var(--local)"
				transform="rotate(-20 10 36)"
			/>
		</g>
	{/if}
</svg>

<style>
	.bot {
		color: var(--text);
	}
	.body {
		transform-origin: 48px 84px;
		animation: bob 3.2s var(--ease) infinite;
	}
	.party .body {
		animation: hop 900ms var(--ease-spring) 2;
	}
	.confetti {
		animation: pop 900ms var(--ease) both;
	}
	@keyframes bob {
		0%,
		100% {
			transform: translateY(0);
		}
		50% {
			transform: translateY(-2px);
		}
	}
	@keyframes hop {
		50% {
			transform: translateY(-6px) scale(1.02);
		}
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: scale(0.6);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}
	:global([data-calm='true']) .body,
	:global([data-calm='true']) .confetti {
		animation: none;
	}
</style>
