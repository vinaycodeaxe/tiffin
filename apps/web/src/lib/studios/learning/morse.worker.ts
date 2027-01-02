/// <reference lib="webworker" />
// Reads Morse code from a sound, away from the page.
import { listen } from '@tiffin/tools/lib/morse-sound';

export interface MorseSound {
	id: number;
	samples: Float32Array;
	rate: number;
}
export interface MorseHeard {
	id: number;
	heard: ReturnType<typeof listen>;
}

self.onmessage = ({ data: { id, samples, rate } }: MessageEvent<MorseSound>) =>
	postMessage({ id, heard: listen(samples, rate) } satisfies MorseHeard);
