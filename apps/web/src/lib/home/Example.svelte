<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import { example } from './example.js';
	import after from './sunset-after.jpg';
	import before from './sunset.svg';

	let { href }: { href: string } = $props();
	const sizes = {
		before: formatBytes(example.before, 0),
		after: formatBytes(example.after, 0)
	};
</script>

<section class="card" aria-labelledby="example-h">
	<div class="split">
		<img src={before} alt={tr('Before')} width="1200" height="675" />
		<img src={after} alt={tr('After')} width="1200" height="675" loading="lazy" />
		<span class="size"><span>{tr('Before')}</span> <strong>{sizes.before}</strong></span>
		<span class="size"><span>{tr('After')}</span> <strong>{sizes.after}</strong></span>
	</div>
	<div class="text">
		<h2 id="example-h">
			{tr('{percent}% smaller, same picture', { percent: example.percent })}
		</h2>
		<p class="muted">
			{tr(
				'The sample photo above, after Compress image with its standard settings. It is still {size} pixels.',
				{ size: '1200\u00a0×\u00a0675' }
			)}
		</p>
		<a class="see-all" {href}>{tr('Compress image')}<Icon name="arrow-right" size={16} /></a>
	</div>
</section>

<style>
	section {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.split {
		position: relative;
		aspect-ratio: 16 / 9;
		background: var(--tile);
	}
	img {
		position: absolute;
		inset: 0;
		inline-size: 100%;
		block-size: 100%;
		object-fit: cover;
	}
	/* The compressed file covers the right half, whichever way the page reads. */
	img + img {
		clip-path: inset(0 0 0 50%);
	}
	.split::after {
		content: '';
		position: absolute;
		inset-block: 0;
		left: 50%;
		inline-size: 2px;
		translate: -50%;
		background: #fff;
	}
	.size {
		position: absolute;
		bottom: 10px;
		left: 10px;
		padding: 3px 10px;
		border-radius: 999px;
		background: rgb(14 15 18 / 0.78);
		color: #fff;
		font-size: var(--fs-12);
		line-height: 1.5;
	}
	.size + .size {
		right: 10px;
		left: auto;
	}
	.text {
		display: grid;
		gap: 4px;
		padding: var(--s-4);
	}
	h2 {
		font-size: var(--fs-20);
	}
	p {
		font-size: var(--fs-14);
	}
	.see-all {
		justify-self: start;
	}
	/* Beside the goals: from the top of their cards to the bottom. */
	@media (width >= 1040px) {
		section {
			margin-block-start: 40px;
		}
		.split {
			flex: 1;
			aspect-ratio: auto;
			min-block-size: 180px;
		}
	}
	@media (width < 720px) {
		.split {
			aspect-ratio: 5 / 2;
		}
		.text {
			padding: var(--s-3) var(--s-4) var(--s-2);
		}
	}
</style>
