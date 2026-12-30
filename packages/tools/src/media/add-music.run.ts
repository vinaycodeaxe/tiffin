import { phrase, messageDetail, renameFile, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import type { Input, InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { AUDIO_PREFS, CONTAINERS, containerFor, discardReason, mediabunny, openMedia, openOutput, outputFormat, type Mediabunny } from '../lib/media';
import { soundtrack, SoundWriter, type MixSource } from '../lib/music-mix';
import { checkMusic, copyLimitMB, type MediaFacts, type MusicReport } from '../lib/music-settings';
import { makeFile, throwIfAborted } from '../lib/util';
import { aacStartsOnTime, audioBlock } from '../lib/video-out';
import { sampleClip, sampleTune } from './sample-clip';

interface Opened {
	input: Input;
	video: InputVideoTrack | null;
	audio: InputAudioTrack | null;
	/** Where the timeline starts: never before zero, and the same for both tracks so they stay in sync. */
	start: number;
}

async function open(file: TFile): Promise<Opened> {
	const { input } = await openMedia(file);
	try {
		const video = await input.getPrimaryVideoTrack();
		const audio = await input.getPrimaryAudioTrack();
		return { input, video, audio, start: Math.max(0, await input.getFirstTimestamp()) };
	} catch (error) {
		input.dispose();
		throw error;
	}
}

const lasts = async (track: InputVideoTrack | InputAudioTrack, start: number) => Math.max(0, (await track.computeDuration()) - start);

async function facts(file: TFile): Promise<MediaFacts> {
	const { input, video, audio, start } = await open(file);
	try {
		const main = video ?? audio;
		return {
			seconds: main ? await lasts(main, start) : 0,
			sound: !!audio,
			playable: !!audio && (await audio.canDecode()),
			picture: video && { width: video.displayWidth, height: video.displayHeight, codec: video.codec }
		};
	} finally {
		input.dispose();
	}
}

const report = (value: MediaFacts | MusicReport) => makeFile('facts.json', 'application/json', JSON.stringify(value));

/** The sound format this file can hold and this browser can make, at the music's own rate where possible. */
async function soundFormat(M: Mediabunny, container: keyof typeof AUDIO_PREFS, musicRate: number) {
	const supported = outputFormat(M, container).getSupportedAudioCodecs();
	for (const codec of AUDIO_PREFS[container]) {
		if (!supported.includes(codec)) continue;
		const rate = codec === 'aac' && musicRate === 44_100 ? musicRate : 48_000;
		if (!(await M.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: rate }))) continue;
		if (codec === 'aac' && !(await aacStartsOnTime(M, 2))) continue;
		return { codec, rate };
	}
	throw new ToolError(
		phrase("This browser can't make {value} audio.", { value: CONTAINERS[container].label }),
		'Convert the video to WebM first, or try Chrome, Edge or Safari.'
	);
}

async function add(videoFile: TFile, musicFile: TFile, settings: unknown, ctx: RunContext): Promise<TFile[]> {
	const film = await open(videoFile);
	const song = await open(musicFile).catch((error: unknown) => {
		film.input.dispose();
		throw error;
	});
	let place: Awaited<ReturnType<typeof openOutput>> | undefined;
	try {
		if (!film.video) throw new ToolError(phrase('“{name}” has no video.', { name: videoFile.name }), 'Choose a video first, then the music.');
		if (!song.audio) throw new ToolError(phrase('“{name}” has no sound.', { name: musicFile.name }), 'Choose another music file.');
		if (!(await song.audio.canDecode()))
			throw new ToolError(phrase("This browser can't read the sound in “{name}”.", { name: musicFile.name }), 'Convert it to MP3 or WAV first.');
		const keeps = (settings as { mode?: string })?.mode === 'mix' && film.audio;
		if (keeps && !(await film.audio!.canDecode()))
			throw new ToolError(
				phrase("This browser can't read the sound in “{name}”.", { name: videoFile.name }),
				'Choose “Music only” instead, or try Chrome, Edge or Safari.'
			);

		const container = containerFor(await film.input.getMimeType(), true);
		const M = await mediabunny(container);
		if (outputFormat(M, container).negativeTimestampSupport !== 'full') {
			// WebM and MKV can't hide frames before zero as MP4 does. Start everything at the first copied frame.
			const key = await new M.EncodedPacketSink(film.video).getKeyPacket(film.start, { verifyKeyPackets: true });
			if (key) film.start = Math.min(film.start, key.timestamp);
		}
		const seconds = await lasts(film.video, film.start);
		const music: MixSource = { track: song.audio, start: song.start, seconds: await lasts(song.audio, song.start) };
		const original: MixSource | null = keeps ? { track: film.audio!, start: film.start, seconds: await lasts(film.audio!, film.start) } : null;
		const checked = checkMusic(settings, { seconds }, music);
		// Speech can run on a moment past the last picture. Keep it.
		const duration = Math.max(seconds, original?.seconds ?? 0);
		if (!(duration > 0)) throw new ToolError(phrase('“{name}” is too short.', { name: videoFile.name }));

		const { codec, rate } = await soundFormat(M, container, song.audio.sampleRate);
		// The picture as it is, and new sound of 192 kbit/s.
		const { target, format } = (place = await openOutput(M, container, videoFile.blob.size + 24_000 * duration, ctx));
		const plan = async (mode: 'forced' | 'preferred') => {
			const output = new M.Output({ format, target });
			const picture = await M.Conversion.init({
				input: film.input,
				output,
				tracks: 'primary',
				composable: true,
				audio: { discard: true },
				trim: { start: film.start },
				copy: { mode, boundaryPolicy: 'expand', shiftTolerance: Infinity },
				showWarnings: false
			});
			return { output, picture, copied: mode === 'forced', lost: picture.discardedTracks.filter((d) => d.track === film.video) };
		};
		// Re-encode the picture only when this file type can't hold it as it is.
		let made = await plan('forced');
		if (made.lost.length) made = await plan('preferred');
		const { output, picture, copied, lost } = made;
		if (lost.length)
			throw new ToolError(
				discardReason(lost.map((d) => ({ reason: d.reason, type: d.track.type, codec: d.track.codec })), container),
				'Convert the video to MP4 first, or try Chrome, Edge or Safari.'
			);
		const source = new M.AudioSampleSource({ codec, quality: new M.Quality('high') });
		output.addAudioTrack(source);
		const writer = new SoundWriter(M, source, rate, (first) => audioBlock(codec, first));
		const cancel = () => void picture.cancel().then(() => output.cancel());
		ctx.signal.addEventListener('abort', cancel);
		// Whichever is further behind: usually the sound, but re-encoding the picture takes much longer.
		const done = { picture: 0, sound: 0 };
		const tell = () => ctx.progress(0.05 + 0.9 * Math.min(done.picture, done.sound), copied ? 'Mixing the sound' : 'Converting');
		picture.onProgress = (part) => {
			done.picture = part;
			tell();
		};
		try {
			await output.start();
			await Promise.all([
				picture.execute(),
				(async () => {
					for await (const planes of soundtrack(M, { original, music, settings: checked, duration, rate, signal: ctx.signal })) {
						await writer.write(planes);
						done.sound = writer.seconds / duration;
						tell();
					}
					await writer.finish();
				})()
			]);
			await output.finalize();
		} catch (error) {
			throwIfAborted(ctx.signal);
			if (error instanceof ToolError) throw error;
			throw new ToolError(
				phrase('Adding the music failed: {value}', { value: phrase(messageDetail(error)) }),
				'A file may be damaged, or use a feature this browser can’t process.'
			);
		} finally {
			ctx.signal.removeEventListener('abort', cancel);
			if (output.state !== 'finalized') await output.cancel();
		}
		const { ext, mime } = CONTAINERS[container];
		const file = makeFile(renameFile(videoFile.name, { ext, suffix: 'music' }), mime, await place.finish());
		// Never hand over a file that lost its picture, its sound or its length on the way.
		const result = await facts(file);
		if (!result.picture || !result.sound || Math.abs(result.seconds - seconds) > 0.25)
			throw new ToolError('The new video didn’t come out right, so nothing was saved.', 'Try another browser, or convert the video first.');
		return [file, report({ seconds: result.seconds, copied } satisfies MusicReport)];
	} catch (error) {
		await place?.discard();
		throw error;
	} finally {
		film.input.dispose();
		song.input.dispose();
	}
}

export const run: RunFn = async (files, params, ctx) => {
	if (params.action === 'sample') return [await sampleClip(await import('mediabunny'), ctx), sampleTune()];
	const limit = copyLimitMB(ctx.device);
	const large = files.find((f) => f.blob.size > limit * 1e6);
	if (large) throw new ToolError(phrase('Use files up to {limit} MB on this device.', { limit }));
	const [first, second] = files;
	if (params.action === 'inspect' && first) return [report(await facts(first))];
	if (!first || !second || files.length !== 2) throw new ToolError('Choose one video and one music file.');
	return add(first, second, params.settings, ctx);
};
