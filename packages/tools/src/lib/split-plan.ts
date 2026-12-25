/** Where to cut a video into parts. No media library here: the page shows the plan before anything runs. */
import { ToolError, type Params } from '@tiffin/core';
import { num, str } from './util';

export type SplitChoice = { seconds: number } | { parts: number };

export const MAX_PARTS = 100;
/** A leftover shorter than this joins the last part instead of becoming a useless clip. */
const LEFTOVER = 0.5;
const CLOSE = 0.0005;

export function splitChoice(params: Params): SplitChoice {
	const by = str(params.by, '30');
	if (by === 'parts') {
		const parts = num(params.parts);
		if (!Number.isInteger(parts) || parts < 2 || parts > MAX_PARTS) throw new ToolError('Choose from 2 to 100 parts.');
		return { parts };
	}
	const seconds = num(by === 'custom' ? params.seconds : by);
	if (!(seconds >= 1 && seconds <= 3600)) throw new ToolError('Choose a length from 1 second to 1 hour for each part.');
	return { seconds };
}

function checkCount(count: number) {
	if (count > MAX_PARTS) throw new ToolError('That would make more than 100 parts.', 'Choose a longer length for each part.');
}

/** The times to cut at, not counting the start and end. Empty when everything fits in one part. */
export function exactCuts(duration: number, choice: SplitChoice): number[] {
	if ('parts' in choice) {
		if (!(duration / choice.parts >= 0.1)) throw new ToolError('This video is too short for that many parts.');
		return Array.from({ length: choice.parts - 1 }, (_, i) => ((i + 1) * duration) / choice.parts);
	}
	const count = Math.max(1, Math.ceil((duration - LEFTOVER) / choice.seconds));
	checkCount(count);
	return Array.from({ length: count - 1 }, (_, i) => (i + 1) * choice.seconds);
}

export interface KeyFrames {
	/** The last key frame at or before a time, and the first one after it. */
	before(time: number): Promise<number | null>;
	after(time: number): Promise<number | null>;
}

/**
 * Cuts moved back to key frames, where a video can be cut without re-encoding. Parts follow on from each other
 * with nothing repeated or lost, and none is longer than asked for unless its key frames are further apart than that.
 */
export async function quickCuts(duration: number, choice: SplitChoice, keys: KeyFrames): Promise<number[]> {
	const targets = 'parts' in choice ? exactCuts(duration, choice) : null;
	// The picture can start after the sound. A cut at the first key frame would leave a part with only sound.
	const first = (await keys.after(-Infinity)) ?? 0;
	const cuts: number[] = [];
	let from = 0;
	for (let i = 0; targets ? i < targets.length : duration - from > (choice as { seconds: number }).seconds + LEFTOVER; i++) {
		const target = targets ? targets[i]! : from + (choice as { seconds: number }).seconds;
		const shown = Math.max(from, first);
		let cut = await keys.before(target + CLOSE);
		if (cut === null || cut <= shown + CLOSE) cut = await keys.after(Math.max(shown, targets ? 0 : target) + CLOSE);
		if (cut === null || duration - cut < CLOSE) break;
		cuts.push(cut);
		checkCount(cuts.length + 1);
		from = cut;
	}
	return cuts;
}

export function partsOf(duration: number, cuts: number[]): { start: number; end: number }[] {
	const edges = [0, ...cuts, duration];
	return cuts.concat(0).map((_, i) => ({ start: edges[i]!, end: edges[i + 1]! }));
}
