import { phrase, ToolError, type RunContext, type TFile } from '@tiffin/core';
import type { Mediabunny } from '../lib/media';
import { CONTAINERS } from '../lib/media';
import { createCanvas, ctx2d } from '../lib/image';
import { SoundWriter } from '../lib/music-mix';
import { makeFile, throwIfAborted, u8Part } from '../lib/util';
import { AUDIO_RATE } from '../lib/video-edit';
import { audioBlock, chooseCodecs, writeFrame } from '../lib/video-out';
import { pcmWav } from '../lib/wav';

export const SAMPLE_SECONDS = 12;
const SIZE = { width: 640, height: 360 };
const FPS = 15;

/** An original drawing: the sun crosses the sky while a counter and a bar show the time. */
export function drawSample(g: OffscreenCanvasRenderingContext2D, at: number) {
	const { width, height } = SIZE;
	const t = at / SAMPLE_SECONDS;
	const sky = g.createLinearGradient(0, 0, 0, height);
	const warm = Math.abs(t - 0.5) * 2;
	sky.addColorStop(0, `hsl(${215 - 15 * warm} 62% ${58 - 22 * warm}%)`);
	sky.addColorStop(1, `hsl(${200 - 170 * warm} 78% ${80 - 14 * warm}%)`);
	g.fillStyle = sky;
	g.fillRect(0, 0, width, height);
	const x = 60 + (width - 120) * t;
	const y = 240 - 170 * Math.sin(Math.PI * t);
	g.fillStyle = '#ffe28a';
	g.beginPath();
	g.arc(x, y, 34, 0, 2 * Math.PI);
	g.fill();
	for (const [colour, base, swell, shift] of [['#3f6f7d', 268, 26, 0], ['#2c5260', 296, 20, 2.1], ['#1d3b47', 322, 14, 4]] as const) {
		g.fillStyle = colour;
		g.beginPath();
		g.moveTo(0, height);
		for (let i = 0; i <= width; i += 16) g.lineTo(i, base - swell * Math.sin(i / 92 + shift));
		g.lineTo(width, height);
		g.fill();
	}
	g.fillStyle = 'rgb(0 0 0 / 55%)';
	g.fillRect(20, 20, 116, 62);
	g.fillStyle = '#fff';
	g.font = 'bold 44px sans-serif';
	g.textBaseline = 'middle';
	g.textAlign = 'center';
	g.fillText(`${Math.floor(at)}s`, 78, 53);
	g.fillStyle = 'rgb(255 255 255 / 35%)';
	g.fillRect(0, height - 10, width, 10);
	g.fillStyle = '#ffe28a';
	g.fillRect(0, height - 10, width * t, 10);
}

/** One soft tick a second, higher every fourth. */
export function sampleSound(at: number): number {
	const beat = Math.floor(at);
	const t = at - beat;
	return t < 0.12 ? 0.2 * Math.sin((Math.PI * t) / 0.12) ** 2 * Math.sin(2 * Math.PI * (beat % 4 ? 440 : 660) * t) : 0;
}

export async function sampleClip(M: Mediabunny, ctx: RunContext): Promise<TFile> {
	// Safari had no sound encoder before version 26. A silent sample still shows how a tool works.
	const chosen = await chooseCodecs(M, 'video/mp4', SIZE, 2).catch(() => chooseCodecs(M, 'video/mp4', SIZE));
	const output = new M.Output({ format: chosen.format, target: new M.BufferTarget() });
	const quality = new M.Quality('medium');
	const video = new M.VideoSampleSource({ codec: chosen.video, quality, keyFrameInterval: 2 });
	const audio = chosen.audio ? new M.AudioSampleSource({ codec: chosen.audio, quality }) : null;
	output.addVideoTrack(video);
	if (audio) output.addAudioTrack(audio);
	const canvas = createCanvas(SIZE.width, SIZE.height);
	const g = ctx2d(canvas);
	const sound = audio && new SoundWriter(M, audio, AUDIO_RATE, (first) => audioBlock(chosen.audio!, first));
	try {
		await output.start();
		for (let i = 0; i < FPS * SAMPLE_SECONDS; i++) {
			throwIfAborted(ctx.signal);
			drawSample(g, i / FPS);
			await writeFrame(M, video, g.getImageData(0, 0, SIZE.width, SIZE.height), i / FPS, (i + 1) / FPS);
			const from = Math.round((i * AUDIO_RATE) / FPS);
			const plane = Float32Array.from({ length: Math.round(((i + 1) * AUDIO_RATE) / FPS) - from }, (_, j) => sampleSound((from + j) / AUDIO_RATE));
			await sound?.write([plane, plane]);
			ctx.progress((i + 1) / (FPS * SAMPLE_SECONDS), phrase('Drawing the sample video'));
		}
		await sound?.finish();
		video.close();
		await output.finalize();
	} finally {
		canvas.width = canvas.height = 0;
		if (output.state !== 'finalized') await output.cancel();
	}
	const { buffer } = output.target;
	if (!buffer) throw new ToolError('Could not make the sample video.');
	const { ext, mime } = CONTAINERS[chosen.container];
	return makeFile(`sample-video.${ext}`, mime, u8Part(new Uint8Array(buffer)));
}

/** An original eight-second tune: soft plucks over four chords. */
export function sampleTune(): TFile {
	const rate = 44_100;
	const chords = [[57, 64, 69, 72], [53, 60, 65, 69], [48, 55, 64, 67], [55, 62, 67, 71]];
	const step = rate / 4;
	const left = new Float32Array(8 * rate);
	const right = new Float32Array(8 * rate);
	for (let n = 0; n < 32; n++) {
		const chord = chords[Math.floor(n / 8)]!;
		const hz = 440 * 2 ** ((chord[[0, 2, 1, 3, 2, 3, 1, 2][n % 8]!]! - 69) / 12);
		const pan = 0.35 + (0.3 * (n % 3)) / 2;
		for (let i = 0; i < 1.4 * rate; i++) {
			const at = Math.floor(n * step) + i;
			if (at >= left.length) break;
			const t = i / rate;
			const tone = Math.min(1, t / 0.006) * Math.exp(-3.2 * t) * Math.min(1, (1.4 - t) * 20);
			const v = 0.2 * tone * (Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(4 * Math.PI * hz * t) + 0.12 * Math.sin(6 * Math.PI * hz * t));
			left[at] = left[at]! + v * (1 - pan);
			right[at] = right[at]! + v * pan;
		}
	}
	return makeFile('sample-tune.wav', 'audio/wav', u8Part(pcmWav([left, right], rate)));
}
