import { english, phrase, CancelledError, ToolError, type DeviceInfo, type TFile, type Translator } from '@tiffin/core';
import { maxGifFrames, setMB } from './still-limits';
import { throwIfAborted } from './util';

export interface StillFrame {
	file: TFile;
	width: number;
	height: number;
	delay: number;
}

export function selectionIssue(count: number, bytes: number) {
	if (count > maxGifFrames) return phrase('Use up to {maxGifFrames} frames.', { maxGifFrames });
	if (bytes > setMB * 1e6) return phrase('Keep the combined files under {gifMB} MB.', { gifMB: setMB });
}

export function selectionError(count: number, bytes: number, tr: Translator = english) {
	const issue = selectionIssue(count, bytes);
	return issue ? tr(issue.source, issue.values) : '';
}

export function gifPlan(frames: StillFrame[], side: number, device: DeviceInfo, tr: Translator = english):
	{ error: string } | { width: number; height: number; duration: number } {
	const first = frames[0];
	if (!first || frames.length < 2) return { error: tr('Add at least two stills.') };
	const selection = selectionError(frames.length, frames.reduce((n, f) => n + f.file.blob.size, 0), tr);
	if (selection) return { error: selection };
	const invalid = frames.findIndex(({ delay }) => !Number.isInteger(delay) || delay < 20 || delay > 10_000 || delay % 10 !== 0);
	if (invalid >= 0) return { error: tr('Frame {value}: use 20 to 10,000 ms in steps of 10.', { value: invalid + 1 }) };
	if (!Number.isInteger(side) || side < 1 || side > 1024) return { error: tr('Choose a maximum side up to 1024 px.') };
	const scale = Math.min(1, side / Math.max(first.width, first.height));
	const width = Math.max(1, Math.round(first.width * scale));
	const height = Math.max(1, Math.round(first.height * scale));
	const budget = device.platform === 'desktop' ? 20 : 8;
	if (width * height * frames.length > budget * 1e6)
		return { error: tr('This device allows {budget} megapixels across all GIF frames. Choose a smaller size or remove frames.', {
			budget
		}) };
	return { width, height, duration: frames.reduce((n, f) => n + f.delay, 0) };
}

export interface GifRequest {
	frames: StillFrame[];
	side: number;
	loop: boolean;
	device: DeviceInfo;
}

export type GifUpdate = { current: number } | { gif: Blob } | { error: string };

/** Termination also stops synchronous palette work partway through a large frame. */
export async function encodeStills(request: GifRequest, signal: AbortSignal, progress: (frame: number) => void) {
	throwIfAborted(signal);
	const worker = new Worker(new URL('../image/stills.worker.ts', import.meta.url), { type: 'module', name: 'tiffin-still-gif' });
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await new Promise<Blob>((resolve, reject) => {
			signal.addEventListener('abort', () => reject(new CancelledError()), { once: true });
			const watchdog = () => {
				clearTimeout(timer);
				timer = setTimeout(() => reject(new ToolError('Encoding stalled. Choose a smaller GIF size and try again.')), 60_000);
			};
			worker.onerror = (event) => {
				event.preventDefault();
				reject(new ToolError('Could not load the GIF encoder. Open the tool online once and try again.'));
			};
			worker.onmessageerror = () => reject(new ToolError('Could not read the GIF result.'));
			worker.onmessage = ({ data }: MessageEvent<GifUpdate>) => {
				if ('error' in data) reject(new ToolError(data.error));
				else if ('gif' in data) resolve(data.gif);
				else {
					watchdog();
					progress(data.current);
				}
			};
			watchdog();
			worker.postMessage(request);
		});
	} finally {
		clearTimeout(timer);
		worker.terminate();
	}
}
