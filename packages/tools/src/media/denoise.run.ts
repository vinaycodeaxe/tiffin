import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import type { AudioSample } from 'mediabunny';
import { loadRnnoise, rnnoiseFrames, RNN_RATE, StreamDenoiser } from '../lib/denoise';
import { CONTAINERS, containerFor, formatTime, openMedia, planarSample, samplePlanes, transcode } from '../lib/media';
import { makeFile, num, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const { M, input } = await openMedia(f);
	let channels: number;
	let hasVideo: boolean;
	let container;
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new ToolError(phrase('“{name}” has no sound to clean up.', { name: f.name }));
		channels = Math.min(2, track.numberOfChannels);
		hasVideo = !!(await input.getPrimaryVideoTrack());
		container = containerFor(await input.getMimeType(), hasVideo);
	} finally {
		input.dispose();
	}

	ctx.progress(0.03, 'Loading noise removal');
	const res = await fetch(ctx.assetUrl('/vendor/rnnoise/rnnoise.wasm'));
	if (!res.ok) throw new ToolError("Couldn't load the noise-removal engine.", 'Connect to the internet once; after that it works offline.');
	const rnn = rnnoiseFrames(await loadRnnoise(await res.arrayBuffer()), channels);
	const denoiser = new StreamDenoiser(channels, rnn.process, num(params.strength, 100) / 100);
	let t0: number | null = null;
	let emitted = 0;
	const process = (sample: AudioSample): AudioSample | null => {
		t0 ??= sample.timestamp;
		const planes = samplePlanes(sample);
		sample.close();
		const clean = denoiser.push(planes);
		if (!clean[0]?.length) return null;
		// Output is gathered in whole frames, so it carries its own continuous timeline.
		const out = planarSample(M, clean, RNN_RATE, t0 + emitted / RNN_RATE);
		emitted += clean[0].length;
		return out;
	};
	try {
		const out = await transcode(f, { container, audio: { channels, sampleRate: RNN_RATE, process } }, ctx);
		ctx.log(
			phrase('{name}: cleaned {emitted} of sound{value}', {
				name: f.name,
				emitted: formatTime(emitted / RNN_RATE),
				value: hasVideo ? phrase(', video untouched') : ''
			})
		);
		const info = CONTAINERS[container];
		return [makeFile(renameFile(f.name, { ext: info.ext, suffix: 'clean' }), info.mime, u8Part(out.bytes))];
	} finally {
		rnn.destroy();
	}
};
