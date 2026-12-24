import { onDestroy } from 'svelte';
import {
	ToolError,
	uiLabel,
	type Params,
	type TFile,
	type ToolMeta,
	type UiMessage
} from '@tiffin/core';
import { executor } from '#lib/engine/executor.js';
import { fileError } from '#lib/files.js';

/** One task at a time in the tool's worker. Stopping ends that worker, so a stuck decoder can't hold up the page. */
export class MediaJob {
	busy = $state(false);
	progress = $state(0);
	status = $state<UiMessage>('');
	error = $state<UiMessage>('');
	private controller?: AbortController;
	private watchdog?: ReturnType<typeof setTimeout>;

	constructor(private tool: ToolMeta) {
		onDestroy(() => this.stop());
	}

	stop() {
		this.controller?.abort();
		this.controller = undefined;
		clearTimeout(this.watchdog);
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
		this.status = status;
		const alive = () => {
			clearTimeout(this.watchdog);
			this.watchdog = setTimeout(() => {
				this.stop();
				this.error = uiLabel(
					'This stopped responding, so nothing was saved. Try a shorter file or another browser.'
				);
			}, 60_000);
		};
		alive();
		try {
			const out = await executor.run(this.tool, files, params, {
				signal,
				onLog: () => {},
				onProgress: (fraction, message) => {
					if (signal.aborted) return;
					this.progress = fraction;
					if (message) this.status = message;
					alive();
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
