<script lang="ts">
	import { page } from '$app/state';
	import { link } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';

	const notFound = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{pageTitle(notFound ? 'Page not found' : 'Something went wrong')}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section class="container err">
	<TiffinBot mood="oops" size={120} />
	<h1>{notFound ? "This page isn't on the menu" : 'Something went wrong'}</h1>
	<p class="muted">
		{notFound
			? 'The link may be old, or the tool has a new name.'
			: (page.error?.message ?? 'Please try again.')}
	</p>
	<div class="actions">
		<Button variant="primary" icon="search" onclick={() => (ui.paletteOpen = true)}>
			Search tools
		</Button>
		<Button href={link('/')} icon="house">Home</Button>
	</div>
</section>

<style>
	.err {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: var(--s-4);
		padding-top: var(--s-8);
	}
	h1 {
		font-size: var(--fs-32);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
		justify-content: center;
	}
</style>
