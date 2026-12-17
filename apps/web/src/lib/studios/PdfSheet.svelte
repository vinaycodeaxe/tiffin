<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { fileError, openDocument, pagePreview, previewUrl } from './applicants/pdf';

	let {
		file,
		page,
		alt,
		maxSide = 1800,
		children
	}: {
		file: TFile;
		page: number;
		alt: string;
		maxSide?: number;
		children?: Snippet<[image: Blob]>;
	} = $props();

	let pdf = $state.raw<PDFDocumentProxy>();
	let image = $state.raw<Blob>();
	let error = $state('');

	$effect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		pdf = image = undefined;
		error = '';
		void openDocument(file, signal).then(
			({ doc }) => {
				if (!signal.aborted) pdf = doc;
			},
			(e: unknown) => {
				if (!signal.aborted) error = fileError(e);
			}
		);
		return () => controller.abort();
	});

	$effect(() => {
		if (!pdf) return;
		let stale = false;
		image = undefined;
		error = '';
		void pagePreview(pdf, page, maxSide).then(
			(blob) => {
				if (!stale) image = blob;
			},
			(e: unknown) => {
				if (!stale) error = fileError(e);
			}
		);
		return () => {
			stale = true;
		};
	});
</script>

{#if error}
	<p role="alert">Preview unavailable. {error}</p>
{:else if image}
	{#if children}
		{@render children(image)}
	{:else}
		<img {@attach previewUrl(image)} {alt} />
	{/if}
{:else}
	<p role="status">Rendering {alt}…</p>
{/if}

<style>
	img {
		width: 100%;
		height: auto;
		box-shadow: var(--shadow-1);
	}
</style>
