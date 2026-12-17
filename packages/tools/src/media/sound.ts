import { ToolError } from '@tiffin/core';
import { editAudio, removeCuts, silenceCuts } from '../lib/audio-edit';
import { selectedPlanes, soundLimits, type EditSettings, type Interval, type Recording, type Selection, type TrimSettings } from '../lib/sound';
import { spectrum, type Spectrum } from '../lib/spectrum';
import { pcmWav } from '../lib/wav';
import { practiceRecording } from './practice';
import { openRecording, type MediaReport } from './recording';

export type SoundRequest =
	| { kind: 'open' | 'report'; blob: Blob }
	| { kind: 'practice' }
	| { kind: 'plot'; clip: Recording; range: Selection }
	| { kind: 'render'; clip: Recording; settings: EditSettings | TrimSettings };

export interface Preview {
	kind: 'preview';
	wav: Blob;
	frames: number;
	channels: number;
	clipped: number;
	cuts: Interval[];
}

export type SoundResult =
	| { kind: 'audio'; clip: Recording }
	| { kind: 'report'; report: MediaReport }
	| { kind: 'plot'; plot: Spectrum }
	| Preview;

const read = async (planes: Blob[]) => Promise.all(planes.map(async (p) => new Float32Array(await p.arrayBuffer())));

export async function processSound(request: SoundRequest, mobile: boolean): Promise<SoundResult> {
	switch (request.kind) {
		case 'report':
		case 'open':
			return openRecording(request.blob, request.kind === 'report', mobile);
		case 'practice':
			return openRecording(practiceRecording(), false, mobile);
		case 'plot': {
			const planes = await read(selectedPlanes(request.clip, request.range));
			return { kind: 'plot', plot: spectrum(planes, request.clip.rate) };
		}
		case 'render': {
			const { clip, settings } = request;
			const input = await read(clip.planes);
			let planes: Float32Array[];
			let cuts: Interval[] = [];
			let clipped = 0;
			if (settings.kind === 'edit') {
				({ planes, clipped } = editAudio(input, clip.rate, settings, soundLimits(mobile).samples));
			} else {
				cuts = silenceCuts(input, clip.rate, settings);
				if (!cuts.length) throw new ToolError('No removable pauses at these settings. Check the threshold, minimum pause and margins.');
				planes = removeCuts(input, cuts);
			}
			const wav = new Blob([pcmWav(planes, clip.rate)], { type: 'audio/wav' });
			return { kind: 'preview', wav, frames: planes[0]!.length, channels: planes.length, clipped, cuts };
		}
	}
}
