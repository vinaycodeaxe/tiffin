import { ToolError } from '@tiffin/core';

/** Immutable PCM planes cross worker boundaries as Blobs, not repeated copies of the whole clip. */
export interface Recording {
	rate: number;
	frames: number;
	planes: Blob[];
	format: string;
	codec: string;
}

export function soundLimits(mobile: boolean) {
	return {
		mediaMB: mobile ? 64 : 128,
		audioMB: mobile ? 24 : 48,
		samples: mobile ? 6_000_000 : 12_000_000,
		seconds: 300
	};
}

export const channelModes = [
	{ value: 'keep', label: 'Keep mono or stereo' },
	{ value: 'mix', label: 'Mix to mono' },
	{ value: 'left', label: 'Left only (mono)' },
	{ value: 'right', label: 'Right only (mono)' },
	{ value: 'swap', label: 'Swap left and right' }
] as const;
export type ChannelMode = (typeof channelModes)[number]['value'];

export function selectChannels(planes: Float32Array[], mode: ChannelMode): Float32Array[] {
	if (mode === 'keep' || (mode === 'mix' && planes.length === 1)) return planes;
	if (planes.length !== 2) throw new ToolError('Choose a stereo recording for this channel operation.');
	const [left, right] = [planes[0]!, planes[1]!];
	switch (mode) {
		case 'left': return [left];
		case 'right': return [right];
		case 'swap': return [right, left];
		case 'mix': {
			const mix = new Float32Array(left.length);
			for (let i = 0; i < left.length; i++) mix[i] = (left[i]! + right[i]!) / 2;
			return [mix];
		}
	}
}

export const linearGain = (db: number) => 10 ** (db / 20);

export interface EditSettings {
	kind: 'edit';
	channels: ChannelMode;
	reverse: boolean;
	gain: number;
	speed: number;
	tempo: number;
	pitch: number;
}

export interface TrimSettings {
	kind: 'trim';
	threshold: number;
	minimumMs: number;
	marginMs: number;
	ends: boolean;
}

/** Half-open range in sample frames. */
export type Interval = { start: number; end: number };
export type Selection = Interval & { channel: 'both' | 'left' | 'right' };

export function selectedPlanes(clip: Recording, range: Selection): Blob[] {
	const { channel, start, end } = range;
	if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > clip.frames || start >= end)
		throw new ToolError('Choose a start and a later end within the recording.');
	const planes = channel === 'both' ? clip.planes : [clip.planes[channel === 'left' ? 0 : 1]];
	return planes.map((plane) => {
		if (!plane) throw new ToolError('That channel is unavailable.');
		return plane.slice(start * 4, end * 4);
	});
}
