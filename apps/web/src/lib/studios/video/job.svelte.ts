import { onDestroy } from 'svelte';
import {
	ToolError,
	uiLabel,
	type Params,
	type TFile,
	type ToolMeta,
	type UiMessage
} from '@tiffin/core';
import { runWatched } from '#lib/engine/watched.js';
import { fileError } from '#lib/files.js';

/** One task at a time in the tool's worker. Stopping ends that worker, so a stuck decoder can't hold up the page. */
export class MediaJob {
	busy = $state(false);
	progress = $state(0);
	status = $state<UiMessage>('');
	error = $state<UiMessage>('');
	private controller?: AbortController;

	constructor(private tool: ToolMeta) {
		onDestroy(() => this.stop());
	}

	stop() {
		this.controller?.abort();
		this.controller = undefined;
		this.busy = false;
		this.status = '';
	}

	/** The files it made, or nothing when it was stopped, replaced or failed. `error` says why it failed. */
	async run(files: TFile[], params: Params, status: UiMessage): Promise<TFile[] | undefined> {
		this.stop();
		const controller = (this.controller = new AbortController());
		const { signal } = controller;
		this.error = '';
		this.busy = true;
		this.progress = 0;
		this.status = uiLabel('Waiting for another task to finish…');
		try {
			const out = await runWatched(this.tool, files, params, {
				signal,
				onStart: () => {
					if (!signal.aborted) this.status = status;
				},
				onProgress: (fraction, message) => {
					if (signal.aborted) return;
					this.progress = fraction;
					if (message) this.status = message;
				}
			});
			if (signal.aborted) return;
			if (!out.length || out.some((file) => !file.blob.size))
				throw new ToolError('No usable result was returned.');
			return out;
		} catch (e) {
			if (!signal.aborted) this.error = fileError(e);
		} finally {
			if (this.controller === controller) this.stop();
		}
	}
}
