import { phrase, sniffMime, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import type { AudioCodec, AudioSampleSource, Input, InputAudioTrack, InputVideoTrack, VideoCodec, VideoSampleSource } from 'mediabunny';
import { createCanvas, ctx2d } from '../lib/image';
import {
	AUDIO_PREFS, CONTAINERS, VIDEO_PREFS, autoShortSide, budgetBitrate, nextSizeAttempt, openMedia,
	outputFormat, planarSample, samplePlanes, scaleToShortSide, splitBudget, type Mediabunny
} from '../lib/media';
import { Resampler } from '../lib/merge';
import { makeFile, throwIfAborted } from '../lib/util';
import {
	AUDIO_RATE, audioOverlap, checkEdit, checkFrame, coversFrame, fitsBugReport, outputSize, padded, scaleCover,
	silence, toMillis, videoLimits, type ClipInfo, type Redaction, type Size, type Span, type VideoBox, type VideoEdit
} from '../lib/video-edit';
import { DEMO_SECONDS, DEMO_SIZE, demoSound, drawDemo } from './video-demo';

type Clip = { video: InputVideoTrack; audio?: InputAudioTrack; info: ClipInfo; preroll: number };

const timingError = () => new ToolError('Could not confirm the timing of every frame.', 'Try a clip with a continuous timeline, starting at zero.');
const audioError = () => new ToolError('Could not keep the sound in sync.', 'Use a clip with a single mono or stereo soundtrack.');
const reviewError = () => new ToolError('Could not verify the exported video. No download was made.', 'Try a shorter clip or a different browser.');
const MAX_AUDIO_START = AUDIO_RATE * 0.03;

async function inspect(M: Mediabunny, input: Input, ctx: RunContext): Promise<Clip> {
	const format = await input.getFormat();
	const videos = await input.getVideoTracks();
	const sounds = await input.getAudioTracks();
	const video = videos[0];
	const audio = sounds[0];
	if (!video || videos.length !== 1 || sounds.length > 1)
		throw new ToolError('Use a clip with one video track and at most one audio track.', 'Multiple angles or soundtracks could make the preview misleading.');

	const width = await video.getDisplayWidth();
	const height = await video.getDisplayHeight();
	checkFrame({ width, height }, ctx.device);
	checkFrame({ width: await video.getCodedWidth(), height: await video.getCodedHeight() }, ctx.device);
	if (audio && (![1, 2].includes(audio.numberOfChannels) || !(audio.sampleRate >= 8000 && audio.sampleRate <= 96000))) throw audioError();
	if (!(await video.canDecode()) || (audio && !(await audio.canDecode())))
		throw new ToolError('This browser can’t decode the video or sound in this clip.', 'Try another clip or a recent Chrome, Edge or Safari.');

	// In decode order B-frames can precede the picture shown before them. Build a bounded presentation
	// index without retaining any packets, then require the decoder to produce exactly these pictures.
	const times: number[] = [];
	const { seconds } = videoLimits(ctx.device);
	let preroll = 0;
	let previousEmpty = false;
	let last = -Infinity;
	let end = 0;
	for await (const p of new M.EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
		throwIfAborted(ctx.signal);
		if (!Number.isFinite(p.timestamp) || p.timestamp < 0 || !Number.isFinite(p.duration) || p.duration < 0) throw timingError();
		if (times.length + preroll >= seconds * 60 || p.timestamp >= seconds) throw new ToolError('Too many frames or too long for this device. Trim the clip first.');
		// WebKit's WebM recorder can put zero-duration priming pictures at the first visible
		// timestamp. Decode them for reference, but never give them display time in the export.
		if (format === M.WEBM && times.length === 1 && previousEmpty && p.timestamp === times[0]) preroll++;
		else times.push(p.timestamp);
		previousEmpty = p.duration === 0;
		if (p.timestamp >= last) {
			last = p.timestamp;
			end = last + p.duration;
		}
	}
	times.sort((a, b) => a - b);
	if (last === end) end = (await video.getDurationFromMetadata()) ?? 0;
	const duration = Math.ceil(end * 1000) / 1000;
	if (!times.length || times[0]! > 0.1 || !Number.isFinite(duration) || duration <= last || duration > seconds || times.some((t, i) => i && t <= times[i - 1]!))
		throw timingError();
	if (audio) {
		const audioEnd = await audio.computeDuration();
		if (!(audioEnd > 0 && audioEnd <= duration + 0.1)) throw audioError();
	}
	return { video, audio, preroll, info: { type: format.mimeType, width, height, duration, times, audio: !!audio } };
}

// WebKitGTK advertises AAC but can start a track late after encoder priming. Check a silent
// frame before choosing MP4, rather than discovering the bad clock after encoding the video.
async function aacStartsOnTime(M: Mediabunny, channels: number) {
	const output = new M.Output({ format: outputFormat(M, 'mp4'), target: new M.NullTarget() });
	let first: number | undefined;
	const audio = new M.AudioSampleSource({
		codec: 'aac', quality: new M.Quality('high'),
		onEncodedPacket: (packet) => { first ??= Math.round(packet.timestamp * AUDIO_RATE); }
	});
	output.addAudioTrack(audio);
	const sample = planarSample(M, Array.from({ length: channels }, () => new Float32Array(1024)), AUDIO_RATE, 0);
	try {
		await output.start();
		await audio.add(sample);
		audio.close();
		await output.finalize();
		return first !== undefined && first <= MAX_AUDIO_START;
	} finally {
		sample.close();
		if (output.state !== 'finalized') await output.cancel();
	}
}

async function codecs(M: Mediabunny, type: string, size: Size, channels?: number) {
	const choices: ('mp4' | 'webm')[] = type === 'video/webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
	for (const container of choices) {
		const format = outputFormat(M, container);
		// Keep constant-quality VP9 where available. WebKitGTK's bitrate-only VP9 can
		// ignore the requested rate and distort even solid covers.
		const prefs: VideoCodec[] = container === 'webm' &&
			!(await M.canEncodeVideo('vp9', { ...size, quality: new M.Quality({ quantizer: 32 }) }))
			? ['vp8', 'vp9', 'av1'] : VIDEO_PREFS[container]!;
		const video = await M.getFirstEncodableVideoCodec(prefs.filter((c) => format.getSupportedVideoCodecs().includes(c)), size);
		if (!video) continue;
		const audio = channels ? await M.getFirstEncodableAudioCodec(AUDIO_PREFS[container].filter((c) => format.getSupportedAudioCodecs().includes(c)), {
			numberOfChannels: channels, sampleRate: AUDIO_RATE
		}) : null;
		if (channels && audio === 'aac' && !(await aacStartsOnTime(M, channels))) continue;
		if (!channels || audio) return { container, format, video, audio };
	}
	throw new ToolError('This browser can’t encode a new video with these settings.', 'Try a smaller resolution or a different browser.');
}

/** Require exact, opaque black before encoding. After lossy compression allow small colour errors. */
function checkBlack({ data, width }: ImageData, box: VideoBox, tolerance: number) {
	for (let y = box.top; y < box.top + box.height; y++) {
		const start = (y * width + box.left) * 4;
		for (let i = start; i < start + box.width * 4; i += 4) {
			if (data[i]! > tolerance || data[i + 1]! > tolerance || data[i + 2]! > tolerance || data[i + 3] !== 255)
				throw reviewError();
		}
	}
}

async function writeFrame(M: Mediabunny, target: VideoSampleSource, pixels: ImageData, start: number, end: number, begins = false) {
	const frame = new M.VideoSample(pixels.data, {
		format: 'RGBA', codedWidth: pixels.width, codedHeight: pixels.height, timestamp: start, duration: end - start
	});
	try {
		await target.add(frame, begins ? { keyFrame: true } : undefined);
	} finally {
		frame.close();
	}
}

type Render = { clip: Clip; edit: VideoEdit; size: Size; budget?: { video: number; audio: number } };

async function pictures(M: Mediabunny, { clip, edit, size }: Render, target: VideoSampleSource, ctx: RunContext) {
	const { info } = clip;
	const { width, height } = size;
	const rate = edit.mode === 'speed' ? edit.rate : 1;
	const covers = edit.mode === 'redact' ? edit.covers : [];
	const canvas = createCanvas(width, height);
	const g = ctx2d(canvas);
	// WebKit can ignore drawImage's source rectangle on a VideoFrame. Crop upright canvas
	// pixels instead; otherwise a requested crop can silently turn into a full-frame resize.
	const upright = edit.mode === 'reframe' ? ctx2d(createCanvas(info.width, info.height)) : null;
	let i = 0;
	let preroll = clip.preroll;
	try {
		for await (const sample of new M.VideoSampleSink(clip.video).samples()) {
			try {
				throwIfAborted(ctx.signal);
				if (sample.displayWidth !== info.width || sample.displayHeight !== info.height)
					throw new ToolError('The frame size changed during the video. Use a clip with one resolution.');
				// Equal timestamps can decode in either order. Only skip the confirmed empty samples.
				if (preroll && sample.timestamp === info.times[0] && sample.duration === 0) {
					preroll--;
					continue;
				}
				if (i >= info.times.length || Math.abs(sample.timestamp - info.times[i]!) > 0.000001) throw timingError();
				const start = i ? toMillis(info.times[i]! / rate) : 0;
				const end = toMillis((info.times[i + 1] ?? info.duration) / rate);
				if (!(end > start)) throw timingError();

				// Always rasterise upright, including unmasked frames. No source packet, alpha plane,
				// coded padding, rotation tag or earlier contents of the canvas reach the encoder.
				g.fillStyle = '#000';
				g.fillRect(0, 0, width, height);
				if (edit.mode === 'reframe' && upright) {
					const box = edit.crop;
					upright.clearRect(0, 0, info.width, info.height);
					sample.draw(upright, 0, 0, info.width, info.height);
					g.drawImage(upright.canvas, box.left, box.top, box.width, box.height, 0, 0, width, height);
				} else sample.draw(g, 0, 0, Math.min(info.width, width), Math.min(info.height, height));
				const active = covers.filter((c) => coversFrame(c, info, i));
				const begins = active.some((c) => !i || !coversFrame(c, info, i - 1));
				const boxes = active.map((c) => padded(c.box, size));
				for (const box of boxes) g.fillRect(box.left, box.top, box.width, box.height);
				// Snapshot the actual pixels, not a reference to queued canvas draws.
				const pixels = g.getImageData(0, 0, width, height);
				for (const box of boxes) checkBlack(pixels, box, 0);
				await writeFrame(M, target, pixels, start, end, begins);
				ctx.progress(0.7 * ++i / info.times.length, 'Writing a new video');
			} finally {
				sample.close();
			}
		}
		if (preroll || i !== info.times.length) throw timingError();
		target.close();
	} finally {
		if (upright) upright.canvas.width = upright.canvas.height = 0;
		canvas.width = canvas.height = 0;
	}
}

// WebKitGTK stamps all packets completed by one input with that input's timestamp.
// Feed one packet at a time, accounting for Opus's 312-sample lookahead in the first 20 ms.
function audioBlock(codec: AudioCodec, first: boolean) {
	return codec === 'opus' ? AUDIO_RATE / 50 - (first ? 312 : 0) : 1024;
}

async function sound(M: Mediabunny, track: InputAudioTrack, duration: number, edit: VideoEdit, target: AudioSampleSource, codec: AudioCodec, ctx: RunContext) {
	const rate = track.sampleRate;
	const channels = track.numberOfChannels;
	const speed = edit.mode === 'speed' ? edit.rate : 1;
	const mutes = edit.mode === 'redact' ? edit.mutes : [];
	const resampler = new Resampler(rate * speed, AUDIO_RATE);
	const length = Math.round(duration * rate);
	let consumed = 0;
	let written = 0;
	let heard = false;
	const frames = audioBlock(codec, false);
	let capacity = audioBlock(codec, true);
	const block = Array.from({ length: channels }, () => new Float32Array(frames));
	let buffered = 0;
	async function emit() {
		throwIfAborted(ctx.signal);
		if (!buffered) return;
		const planes = block.map((p) => p.subarray(0, buffered));
		silence(planes, written, mutes);
		const sample = planarSample(M, planes, AUDIO_RATE, written / AUDIO_RATE);
		try {
			await target.add(sample);
			written += sample.numberOfFrames;
			buffered = 0;
			capacity = frames;
		} finally {
			sample.close();
		}
	}
	async function write(planes: Float32Array[]) {
		const count = planes[0]?.length ?? 0;
		for (let offset = 0; offset < count;) {
			const n = Math.min(count - offset, capacity - buffered);
			for (let c = 0; c < channels; c++) block[c]!.set(planes[c]!.subarray(offset, offset + n), buffered);
			buffered += n;
			offset += n;
			if (buffered === capacity) await emit();
		}
	}
	async function padTo(until: number) {
		while (consumed < until) {
			const n = Math.min(until - consumed, Math.floor(rate / 2));
			await write(resampler.push(Array.from({ length: channels }, () => new Float32Array(n))));
			consumed += n;
		}
	}
	for await (const sample of new M.AudioSampleSink(track).samples()) {
		try {
			throwIfAborted(ctx.signal);
			const first = Math.round(sample.timestamp * rate);
			if (sample.sampleRate !== rate || sample.numberOfChannels !== channels || !Number.isSafeInteger(first) || sample.numberOfFrames > rate) throw audioError();
			// Trim negative encoder priming and overlaps, preserve gaps. Count from the same zero as video.
			await padTo(Math.min(first, length));
			const skip = consumed - first;
			const count = Math.min(sample.numberOfFrames - skip, length - consumed);
			if (count > 0) {
				const planes = samplePlanes(sample).map((p) => p.subarray(skip, skip + count));
				await write(resampler.push(planes));
				consumed += count;
				heard = true;
			}
		} finally {
			sample.close();
		}
	}
	// A genuinely shorter soundtrack can end in silence. A decoder stopping early cannot.
	if (!heard || consumed / rate + 0.08 < Math.min(duration, await track.computeDuration())) throw audioError();
	await padTo(length);
	await write(resampler.flush());
	await emit();
	target.close();
}

async function demoTracks(M: Mediabunny, video: VideoSampleSource, audio: AudioSampleSource, codec: AudioCodec, ctx: RunContext) {
	const { width, height } = DEMO_SIZE;
	const canvas = createCanvas(width, height);
	const g = ctx2d(canvas);
	const fps = 10;
	let written = 0;
	try {
		for (let i = 0; i < fps * DEMO_SECONDS; i++) {
			throwIfAborted(ctx.signal);
			drawDemo(g, i / fps);
			await writeFrame(M, video, g.getImageData(0, 0, width, height), i / fps, (i + 1) / fps);
			while (written < (i + 1) * AUDIO_RATE / fps) {
				const count = Math.min(audioBlock(codec, written === 0), DEMO_SECONDS * AUDIO_RATE - written);
				const plane = Float32Array.from({ length: count }, (_, j) => demoSound((written + j) / AUDIO_RATE));
				const sample = planarSample(M, [plane], AUDIO_RATE, written / AUDIO_RATE);
				try {
					await audio.add(sample);
				} finally {
					sample.close();
				}
				written += count;
			}
			ctx.progress((i + 1) / (fps * DEMO_SECONDS), 'Creating the demo recording…');
		}
		video.close();
		audio.close();
	} finally {
		canvas.width = canvas.height = 0;
	}
}

/** Check the decoded samples, not the intended edits or encoder callbacks. */
async function verifySound(M: Mediabunny, track: InputAudioTrack, duration: number, mutes: Span[], ctx: RunContext) {
	let end: number | undefined;
	for await (const sample of new M.AudioSampleSink(track).samples()) {
		try {
			throwIfAborted(ctx.signal);
			const first = Math.round(sample.timestamp * AUDIO_RATE);
			if (sample.sampleRate !== AUDIO_RATE || !Number.isSafeInteger(first) ||
				(end === undefined ? first > MAX_AUDIO_START : Math.abs(first - end) > AUDIO_RATE * 0.002)) throw reviewError();
			end = first + sample.numberOfFrames;
			if (!mutes.length) continue;
			const planes = samplePlanes(sample);
			for (const mute of mutes) {
				const [from, to] = audioOverlap(mute, first, sample.numberOfFrames);
				for (const plane of planes) {
					for (let i = from; i < to; i++) if (!(Math.abs(plane[i]!) < 0.005)) throw reviewError();
				}
			}
		} finally {
			sample.close();
		}
	}
	if (!end || end < 0 || Math.abs(end / AUDIO_RATE - duration) > 0.08) throw reviewError();
}

async function verify(M: Mediabunny, file: TFile, source: ClipInfo, edit: VideoEdit, ctx: RunContext) {
	const input = new M.Input({ source: new M.BlobSource(file.blob), formats: [M.MP4, M.WEBM] });
	const size = outputSize(source, edit);
	const speed = edit.mode === 'speed' ? edit.rate : 1;
	const canvas = createCanvas(size.width, size.height);
	try {
		const { video, audio, info, preroll } = await inspect(M, input, ctx);
		if (preroll || (await input.getTracks()).length !== (source.audio ? 2 : 1) || info.audio !== source.audio ||
			info.width !== size.width || info.height !== size.height || video.rotation || await video.getFlip() ||
			info.times.length !== source.times.length || Math.abs(info.duration - source.duration / speed) > 0.003) throw reviewError();
		const g = ctx2d(canvas);
		let i = 0;
		for await (const sample of new M.VideoSampleSink(video).samples()) {
			try {
				throwIfAborted(ctx.signal);
				if (i >= source.times.length || sample.displayWidth !== size.width || sample.displayHeight !== size.height ||
					Math.abs(sample.timestamp - (i ? toMillis(source.times[i]! / speed) : 0)) > 0.001) throw reviewError();
				if (edit.mode === 'redact') {
					const active = edit.covers.filter((c) => coversFrame(c, source, i) || coversFrame(c, info, i));
					if (active.length) {
						g.clearRect(0, 0, size.width, size.height);
						sample.draw(g, 0, 0);
						const pixels = g.getImageData(0, 0, size.width, size.height);
						for (const { box } of active) checkBlack(pixels, box, 32);
					}
				}
				ctx.progress(0.7 + 0.25 * ++i / info.times.length, 'Reopening the export');
			} finally {
				sample.close();
			}
		}
		if (i !== source.times.length) throw reviewError();
		if (audio) await verifySound(M, audio, info.duration, edit.mode === 'redact' ? edit.mutes : [], ctx);
		return info;
	} finally {
		canvas.width = canvas.height = 0;
		input.dispose();
	}
}

async function encode(M: Mediabunny, render: Render | 'demo', ctx: RunContext) {
	const size = render === 'demo' ? DEMO_SIZE : render.size;
	const budget = render === 'demo' ? undefined : render.budget;
	checkFrame(size, ctx.device);
	const chosen = render === 'demo'
		? await codecs(M, 'video/webm', size, 1)
		: await codecs(M, render.clip.info.type, size, render.clip.audio?.numberOfChannels);
	const output = new M.Output({ format: chosen.format, target: new M.BufferTarget() });
	const limit = videoLimits(ctx.device).mb * 1e6;
	let bytes = 0;
	let videoBytes = 0;
	const checkSize = (packet: { byteLength: number }) => {
		bytes += packet.byteLength;
		if (bytes > limit) throw new ToolError('The export is too large for this device. Try a shorter clip.');
	};
	const quality = budget ? new M.Quality({ bitrate: budget.video, bitrateMode: 'constant' })
		: new M.Quality(chosen.video === 'vp8' ? 'very-high' : 'high');
	const video = new M.VideoSampleSource({
		codec: chosen.video, quality,
		onEncodedPacket(packet) {
			checkSize(packet);
			videoBytes += packet.byteLength;
		}
	});
	output.addVideoTrack(video);
	const audio = chosen.audio ? new M.AudioSampleSource({
		codec: chosen.audio, quality: new M.Quality(budget ? { bitrate: budget.audio } : 'high'), onEncodedPacket: checkSize
	}) : null;
	if (audio) output.addAudioTrack(audio);
	const abort = () => void output.cancel();
	ctx.signal.addEventListener('abort', abort);
	try {
		throwIfAborted(ctx.signal);
		await output.start();
		if (render === 'demo') {
			if (!audio || !chosen.audio) throw audioError();
			await demoTracks(M, video, audio, chosen.audio, ctx);
		} else {
			const { clip, edit } = render;
			await Promise.all([
				pictures(M, render, video, ctx),
				clip.audio && audio && chosen.audio && sound(M, clip.audio, clip.info.duration, edit, audio, chosen.audio, ctx)
			]);
		}
		await output.finalize();
		const buffer = output.target.buffer;
		if (!buffer?.byteLength || buffer.byteLength > limit) throw new ToolError('No usable video was produced. Try a shorter clip.');
		const name = render === 'demo' ? 'demo-recording' : budget ? 'redacted-bug-report'
			: { redact: 'redacted-recording', reframe: 'reframed-video', speed: 'retimed-video' }[render.edit.mode];
		return { file: makeFile(`${name}.${chosen.container}`, CONTAINERS[chosen.container].mime, buffer), videoBytes };
	} finally {
		ctx.signal.removeEventListener('abort', abort);
		if (output.state !== 'finalized') await output.cancel();
	}
}

/** Re-encode the reviewed file, never the original. Keep every timestamp and reapply the
 * protections after scaling so the normal decoded-pixel and audio checks still apply. */
async function compress(M: Mediabunny, clip: Clip, edit: Redaction, ctx: RunContext) {
	const target = 9_000_000;
	const { info } = clip;
	const fps = info.times.length / info.duration;
	const budget = splitBudget(budgetBitrate(target, info.duration), info.audio);
	const short = autoShortSide(budget.video, Math.min(info.width, info.height), fps);
	let plan = { ...budget, short, fps };
	let bytes = 0;
	for (let attempt = 0; attempt < 2; attempt++) {
		const size = scaleToShortSide(info.width, info.height, plan.short);
		const scaled = { ...info, ...size };
		const covers = edit.covers.map((c) => ({ ...c, box: scaleCover(c.box, info, size) }));
		const adjusted = { ...edit, covers };
		checkEdit(adjusted, scaled, ctx.device);
		const { file, videoBytes } = await encode(M, { clip, edit: adjusted, size, budget: plan }, ctx);
		throwIfAborted(ctx.signal);
		bytes = file.blob.size;
		if (fitsBugReport(bytes)) return { file, edit: adjusted, info: scaled };
		const next = nextSizeAttempt(plan, bytes, target, videoBytes * 8 / info.duration);
		if (!next || next.video < 80_000) break;
		plan = { ...next, short: Math.min(next.short, autoShortSide(next.video, plan.short, fps)), fps };
	}
	throw new ToolError(phrase('Still too large ({size} bytes). Trim the recording and try again.', { size: bytes }));
}

const details = (info: ClipInfo) => makeFile('clip.json', 'application/json', JSON.stringify(info));

/** Private studio jobs go through the normal, cancellable media worker, not a recipe or the shelf. */
function editor(mode: VideoEdit['mode']): RunFn {
	return async (files, params, ctx) => {
		if (mode === 'redact' && params.action === 'demo' && files.length === 0) {
			const M = await import('mediabunny');
			try {
				return [(await encode(M, 'demo', ctx)).file];
			} catch (error) {
				throwIfAborted(ctx.signal);
				if (error instanceof ToolError) throw error;
				throw new ToolError('This browser can’t encode a new video with these settings.', 'Try a smaller resolution or a different browser.');
			}
		}
		const file = files[0];
		if (!file || files.length !== 1) throw new ToolError('Choose one video at a time.');
		const { mb } = videoLimits(ctx.device);
		if (file.blob.size > mb * 1e6) throw new ToolError(phrase('Use a clip up to {mb} MB on this device.', { mb }));
		// Reject playlists and renamed non-video files before opening a player or any demuxer.
		const mime = sniffMime(new Uint8Array(await file.blob.slice(0, 32).arrayBuffer()));
		const declared = file.blob.type.split(';')[0]!;
		if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(mime) ||
			(declared && declared !== 'application/octet-stream' && declared !== mime && !(declared === 'video/x-m4v' && mime === 'video/mp4')))
			throw new ToolError('Choose an MP4, MOV or WebM video with a matching file type.');
		throwIfAborted(ctx.signal);
		const { M, input } = await openMedia(file, (m) => [m.MP4, m.QTFF, m.WEBM]);
		try {
			const clip = await inspect(M, input, ctx);
			if (params.action === 'inspect') return [details(clip.info)];
			const edit = params.edit;
			checkEdit(edit, clip.info, ctx.device);
			if (edit.mode !== mode) throw new ToolError('Use the matching video editor for this change.');
			if (params.action === 'compress' && edit.mode === 'redact') {
				const copy = await compress(M, clip, edit, ctx);
				input.dispose();
				const verified = await verify(M, copy.file, copy.info, copy.edit, ctx);
				throwIfAborted(ctx.signal);
				return [copy.file, details(verified)];
			}
			if (params.action !== 'export') throw new ToolError('Use the matching video editor for this change.');
			const { file: output } = await encode(M, { clip, edit, size: outputSize(clip.info, edit) }, ctx);
			input.dispose();
			throwIfAborted(ctx.signal);
			await verify(M, output, clip.info, edit, ctx);
			throwIfAborted(ctx.signal);
			return [output];
		} catch (error) {
			throwIfAborted(ctx.signal);
			if (error instanceof ToolError) throw error;
			throw new ToolError('Could not process this video. No download was made.', 'The clip may be damaged or its codecs unsupported. Try another clip or browser.');
		} finally {
			input.dispose();
		}
	};
}

export const redact = editor('redact');
export const reframe = editor('reframe');
export const speed = editor('speed');
