<script lang="ts">
	import { bitsOf, type Network } from '@tiffin/tools/lib/subnet';
	import { tr } from '#lib/i18n/messages.svelte.js';

	/** An address bit by bit, or digit by digit for IPv6, and how many of them belong to the network. */
	let { network, address }: { network: Network; address: bigint } = $props();

	const bits = $derived(bitsOf(network.family));
	/** How many bits a box stands for, and how many boxes make a group. */
	const step = $derived(network.family === 4 ? 1 : 4);
	const size = $derived(network.family === 4 ? 8 : 4);
	const part = (from: number, length: number) =>
		(address >> BigInt(bits - from - length)) & ((1n << BigInt(length)) - 1n);
	const groups = $derived(
		Array.from({ length: bits / step / size }, (_, group) => ({
			name: network.family === 4 ? String(part(group * 8, 8)) : '',
			digits: Array.from({ length: size }, (_, i) => {
				const from = (group * size + i) * step;
				return {
					text: part(from, step).toString(16),
					/** The share of it that belongs to the network, in percent. */
					share: Math.max(0, Math.min(1, (network.prefix - from) / step)) * 100
				};
			})
		}))
	);
</script>

<figure>
	<div
		class="bits"
		dir="ltr"
		role="img"
		aria-label={tr('The first {count} bits name the network, the other {rest} the device.', {
			count: network.prefix,
			rest: bits - network.prefix
		})}
	>
		{#each groups as { digits, name }, i (i)}
			<div class="group">
				{#if name}<span class="name">{name}</span>{/if}
				<span class="boxes">
					{#each digits as { text, share }, j (j)}
						<span class="box" class:network={share > 0} style:--share="{share}%">{text}</span>
					{/each}
				</span>
			</div>
		{/each}
	</div>
	<figcaption>
		<span>
			<i class="box network" style:--share="100%"></i>
			{tr('Network: {count} bits', { count: network.prefix })}
		</span>
		<span><i class="box"></i> {tr('Device: {count} bits', { count: bits - network.prefix })}</span>
	</figcaption>
</figure>

<style>
	figure {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	.bits {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-3);
		font-family: var(--font-mono);
	}
	.group {
		display: grid;
		gap: 2px;
		justify-items: center;
	}
	.name {
		font-weight: 700;
	}
	.boxes {
		display: flex;
		gap: 2px;
	}
	.box {
		display: grid;
		place-items: center;
		inline-size: 15px;
		block-size: 26px;
		border: 1px dashed var(--line-strong);
		border-radius: 4px;
		font-size: 13px;
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--accent) 26%, transparent) var(--share, 0%),
			transparent var(--share, 0%)
		);
	}
	.network {
		border: 1px solid var(--accent);
	}
	@media (width >= 900px) {
		.box {
			inline-size: 24px;
			block-size: 32px;
			font-size: var(--fs-16);
		}
	}
	figcaption {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		font-size: var(--fs-14);
	}
	figcaption span {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
	}
	figcaption .box {
		inline-size: 16px;
		block-size: 16px;
	}
</style>
