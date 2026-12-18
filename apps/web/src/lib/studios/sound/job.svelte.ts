import { onDestroy } from 'svelte';
import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';

import { soundLimits } from '@tiffin/tools/lib/sound';
import type { SoundRequest, SoundResult } from '@tiffin/tools/media/sound';
import { createToolWorker, getDevice } from '#lib/engine/executor.js';
import type { SoundMessage, SoundReply } from '#lib/engine/tool.worker.js';

export type Intake = { takeFiles: () => TFile[]; accept: string[] };
const mobile = getDevice().platform !== 'desktop';
export const limits = soundLimits(mobile);

/** One short-lived worker per job: cancellation interrupts even a tight FFT or a stuck decoder. */
export class SoundJob {
	busy = $state(false);
	error = $state<UiMessage>('');
	result = $state.raw<SoundResult>();
	private worker?: Worker;
	private timer?: ReturnType<typeof setTimeout>;

	constructor() {
		onDestroy(() => this.clear());
	}

	clear(message = '') {
		clearTimeout(this.timer);
		this.worker?.terminate();
		this.worker = undefined;
		this.result = undefined;
		this.busy = false;
		this.error = message;
	}

	run(request: SoundRequest) {
		this.clear();
		this.busy = true;
		const unavailable = uiLabel(
			'The audio worker could not start. Try going online once or using another browser.'
		);
		try {
			const worker = (this.worker = createToolWorker());
			worker.onmessage = ({ data }: MessageEvent<SoundReply>) => {
				if (worker !== this.worker) return;
				this.clear();
				if (data.kind === 'error') this.error = data.message;
				else this.result = data;
			};
			worker.onerror = (event) => {
				event.preventDefault();
				if (worker === this.worker) this.clear(unavailable);
			};
			this.timer = setTimeout(() => {
				this.clear(
					uiLabel('This took too long on this device. Try a shorter clip or a simpler edit.')
				);
			}, 45_000);
			worker.postMessage({ type: 'sound', request, mobile } satisfies SoundMessage);
		} catch {
			this.clear(unavailable);
		}
	}
}
