import { ToolError, type DeviceInfo } from '@tiffin/core';
import type { CancelRequest, SpeakEvent, SpeakRequest } from './tts.worker';

export interface SpeakOptions {
	text: string;
	voice: string;
	/** 0.5–2 (1 = normal). */
	speed: number;
	device: DeviceInfo;
	/** Absolute URL of the site root, base path included. */
	assets: string;
	/** PACKS_URL, when optional packs live on another host. */
	packs?: string;
	signal?: AbortSignal;
	onProgress?: (fraction: number, message: string) => void;
	/** Sentences arrive in order as soon as each is spoken (24 kHz mono). */
	onAudio?: (samples: Float32Array, index: number, total: number) => void;
}

/**
 * Kokoro text to speech in a worker that stays alive between requests (the voice model loads once).
 * Resolves with every sentence's audio in order; rejects with an AbortError when cancelled.
 */
export class Speaker {
	#worker: Worker | null = null;
	#next = 1;
	#pending = new Map<number, (e: SpeakEvent) => void>();

	#ensure(): Worker {
		if (this.#worker) return this.#worker;
		const worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module', name: 'tts' });
		worker.onmessage = (e: MessageEvent<SpeakEvent>) => this.#pending.get(e.data.id)?.(e.data);
		worker.onerror = (e) => {
			e.preventDefault();
			const error: SpeakEvent = { type: 'error', id: 0, message: e.message || 'The speech engine stopped unexpectedly.' };
			for (const [id, handle] of this.#pending) handle({ ...error, id });
			this.dispose();
		};
		this.#worker = worker;
		return worker;
	}

	speak(opts: SpeakOptions): Promise<Float32Array[]> {
		const worker = this.#ensure();
		const id = this.#next++;
		const chunks: Float32Array[] = [];
		return new Promise<Float32Array[]>((resolve, reject) => {
			const abort = () => worker.postMessage({ type: 'cancel', id } satisfies CancelRequest);
			const finish = () => {
				this.#pending.delete(id);
				opts.signal?.removeEventListener('abort', abort);
			};
			this.#pending.set(id, (m) => {
				if (m.type === 'progress') opts.onProgress?.(m.fraction, m.message);
				else if (m.type === 'audio') {
					chunks[m.index] = m.samples;
					opts.onAudio?.(m.samples, m.index, m.total);
				} else if (m.type === 'done') {
					finish();
					resolve(chunks);
				} else if (m.type === 'cancelled') {
					finish();
					reject(new DOMException('Cancelled', 'AbortError'));
				} else if (m.type === 'error') {
					finish();
					reject(new ToolError(m.message, m.hint));
				}
			});
			if (opts.signal?.aborted) {
				finish();
				return reject(new DOMException('Cancelled', 'AbortError'));
			}
			opts.signal?.addEventListener('abort', abort, { once: true });
			worker.postMessage({
				type: 'speak',
				id,
				text: opts.text,
				voice: opts.voice,
				speed: opts.speed,
				device: opts.device,
				assets: opts.assets,
				packs: opts.packs
			} satisfies SpeakRequest);
		});
	}

	dispose() {
		this.#worker?.terminate();
		this.#worker = null;
		this.#pending.clear();
	}
}
