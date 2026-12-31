import { phrase, formatBytes, ToolError, uiLabel, type TFile } from '@tiffin/core';

import { catalogue } from '#lib/catalogue.js';
import { isLoadFailure, loadFailure } from '#lib/offline.js';
import { holdFiles } from '#lib/storage/held-files.js';
import { toasts } from '#lib/stores/toasts.svelte.js';

export function fileError(error: unknown) {
	if (error instanceof Error && isLoadFailure(error.message)) error = loadFailure();
	if (error instanceof ToolError) return error.description;
	return uiLabel('Could not read this file. Try exporting a new copy from the original app.');
}

/**
 * Save one file via a temporary object URL. Private tools and short-lived studios release it as soon as they discard the
 * file. The browser goes on copying it then, wherever somebody is by now.
 */
export function download(file: TFile, until?: AbortSignal): void {
	until?.throwIfAborted();
	const url = URL.createObjectURL(file.blob);
	const letGo = holdFiles([file]);
	const release = () => URL.revokeObjectURL(url);
	until?.addEventListener('abort', release, { once: true });
	setTimeout(
		() => {
			until?.removeEventListener('abort', release);
			release();
			letGo();
		},
		// A large file takes a while to copy: a minute more for each 600 MB.
		60_000 + file.blob.size / 10_000
	);
	const a = document.createElement('a');
	a.href = url;
	a.download = file.name;
	a.rel = 'noopener';
	document.body.append(a);
	try {
		a.click();
	} finally {
		a.remove();
	}
}

/** Many files → one ZIP (built in a worker), one file → direct download. */
export async function downloadAll(
	files: TFile[],
	name = 'tiffin-files.zip',
	until?: AbortSignal
): Promise<void> {
	if (files.length === 1) return download(files[0]!, until);
	// The page can let go of them before the ZIP is there.
	const letGo = holdFiles(files);
	try {
		const [{ registry }, { executor }] = await Promise.all([
			catalogue(),
			import('#lib/engine/executor.js')
		]);
		until?.throwIfAborted();
		const [zip] = await executor.run(
			registry.require('archive.zip'),
			// Plain copies: Svelte state proxies can't be structured-cloned into the worker.
			files.map((f) => ({ name: f.name, type: f.type, blob: f.blob })),
			{ name, level: 'auto' },
			{ signal: until ?? new AbortController().signal, onProgress: () => {}, onLog: () => {} }
		);
		if (zip) download(zip, until);
	} finally {
		letGo();
	}
}

export function canShare(files: TFile[]): boolean {
	if (!('share' in navigator) || !('canShare' in navigator)) return false;
	try {
		return navigator.canShare({
			files: files.map((f) => new File([f.blob], f.name, { type: f.type }))
		});
	} catch {
		return false;
	}
}

/** Native share sheet (iOS/Android/macOS): files go straight to the app the user picks. True once that has them. */
export async function share(files: TFile[]): Promise<boolean> {
	try {
		await navigator.share({
			files: files.map((f) => new File([f.blob], f.name, { type: f.type }))
		});
		return true;
	} catch (e) {
		if ((e as Error).name !== 'AbortError')
			toasts.show({
				kind: 'error',
				title: "Couldn't open the share sheet",
				body: (e as Error).message
			});
		return false;
	}
}

interface DirHandle {
	getFileHandle(
		name: string,
		o: { create: boolean }
	): Promise<{
		createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }>;
	}>;
}

export function canSaveToFolder(): boolean {
	return (
		typeof (globalThis as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
		'function'
	);
}

/** Chromium: write every file into a folder the user picks (no ZIP needed). False if they don't pick any. */
export async function saveToFolder(files: TFile[]): Promise<boolean> {
	const picker = (
		globalThis as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }
	).showDirectoryPicker;
	let dir: DirHandle;
	try {
		dir = await picker({ mode: 'readwrite' });
	} catch {
		return false;
	}
	let bytes = 0;
	const letGo = holdFiles(files);
	try {
		for (const f of files) {
			const name = f.name.replace(/[\\/:*?"<>|]/g, '_');
			const handle = await dir.getFileHandle(name, { create: true });
			const w = await handle.createWritable();
			await w.write(f.blob);
			await w.close();
			bytes += f.blob.size;
		}
	} finally {
		letGo();
	}
	toasts.show({
		kind: 'success',
		title:
			files.length === 1
				? phrase('Saved {count} file', { count: files.length })
				: phrase('Saved {count} files', { count: files.length }),
		body: formatBytes(bytes)
	});
	return true;
}

export function isPreviewableImage(type: string): boolean {
	return /^image\/(png|jpeg|webp|gif|avif|svg\+xml|bmp)$/.test(type);
}

/** How long WebKit's media pipeline may still read a blob after its element is emptied. */
export const RELEASE_DELAY = 2000;

/**
 * Stop a media element from loading, then revoke its object URL. WebKit tears its media pipeline down
 * asynchronously and can read the blob once more after the element is emptied, logging a failed load if the
 * URL is already gone, so the URL is revoked a moment later.
 */
export function releaseMedia(
	el: HTMLMediaElement | null | undefined,
	url: string | null | undefined
): void {
	if (el) {
		el.pause();
		el.removeAttribute('src');
		el.load();
	}
	if (url) setTimeout(() => URL.revokeObjectURL(url), RELEASE_DELAY);
}
