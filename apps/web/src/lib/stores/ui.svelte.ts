import { goto } from '$app/navigation';
import type { TFile, ToolMeta } from '@tiffin/core';
import { holdFiles } from '#lib/storage/held-files.js';
import { shelf } from './shelf.svelte';
import { toasts } from './toasts.svelte';

class Ui {
	paletteOpen = $state(false);
	/** Files waiting to be picked up by the next tool page (from Magic Drop / shelf). */
	handoff = $state<string[]>([]);
	private temporary?: { tool: string; files: (TFile & { from?: string })[] };
	updateReady = $state(false);

	/**
	 * The receiving tool claims temporary files during navigation, before its lazy import. Files that come from a
	 * tool which keeps them off the shelf aren't put there on their way to the next one either. Nor is what came of a
	 * sample, which the next tool then treats as a sample too.
	 */
	async openWithFiles(href: string, files: TFile[], tool?: ToolMeta, from?: ToolMeta | string) {
		const sender = typeof from === 'string' ? undefined : from;
		const sample = from === 'sample';
		const unshelved = sample || [tool, sender].some((t) => t?.temporary || t?.privateWorkspace);
		const marked = sample ? files.map((f) => ({ ...f, from: 'sample' })) : files;
		const transfer = tool && unshelved ? { tool: tool.id, files: marked } : undefined;
		this.temporary = transfer;
		this.handoff = transfer
			? []
			: shelf.entries(files, sender?.id ?? (from as string | undefined)).map((item) => item.id);
		const release = holdFiles(files);
		try {
			await goto(href);
		} catch {
			this.handoff = [];
			toasts.show({
				kind: 'error',
				title: 'Could not open the next step',
				body: 'Try again or download your files first.'
			});
		} finally {
			if (this.temporary === transfer) this.temporary = undefined;
			release();
		}
	}

	takeTemporary(tool: string) {
		if (this.temporary?.tool !== tool) return [];
		const { files } = this.temporary;
		this.temporary = undefined;
		return files;
	}
}

export const ui = new Ui();
