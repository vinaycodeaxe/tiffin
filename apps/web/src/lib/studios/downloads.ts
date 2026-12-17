import { onDestroy } from 'svelte';
import type { TFile } from '@tiffin/core';
import { download } from '#lib/files.js';

/** Release all outstanding download URLs when the current work is discarded. */
export function studioDownloads() {
	let lifetime: AbortController | undefined;
	function reset() {
		lifetime?.abort();
		lifetime = undefined;
	}
	onDestroy(reset);
	return {
		reset,
		save(file: TFile) {
			lifetime ??= new AbortController();
			download(file, lifetime.signal);
		}
	};
}
