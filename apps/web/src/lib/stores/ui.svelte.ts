import { goto } from '$app/navigation';
import type { TFile, ToolMeta } from '@tiffin/core';
import { shelf } from './shelf.svelte';
import { toasts } from './toasts.svelte';

class Ui {
	paletteOpen = $state(false);
	/** Files waiting to be picked up by the next tool page (from Magic Drop / shelf). */
	handoff = $state<string[]>([]);
	private temporary?: { tool: string; files: TFile[] };
	updateReady = $state(false);

	/** The receiving studio claims temporary files during navigation, before its lazy import. */
	async openWithFiles(href: string, files: TFile[], tool?: ToolMeta, from?: string) {
		const transfer =
			tool?.temporary || tool?.privateWorkspace ? { tool: tool.id, files } : undefined;
		this.temporary = transfer;
		this.handoff = transfer ? [] : shelf.add(files, from).map((item) => item.id);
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
