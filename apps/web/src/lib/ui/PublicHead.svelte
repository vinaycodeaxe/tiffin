<script lang="ts">
	import { publicUrl } from '#lib/site.js';

	let {
		path,
		title,
		description,
		socialTitle
	}: {
		path: `/${string}`;
		title: string;
		description: string;
		socialTitle?: string;
	} = $props();

	const url = $derived(publicUrl(path));
	const image = publicUrl('/tiffin-preview.png');
	const alt = 'Tiffin — private tools for PDFs, images, audio and more. No uploads. Works offline.';
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={url} />
	<meta property="og:type" content="website" />
	<meta property="og:url" content={url} />
	<meta property="og:title" content={socialTitle ?? title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content={image} />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content={alt} />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={socialTitle ?? title} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={image} />
	<meta name="twitter:image:alt" content={alt} />
</svelte:head>
