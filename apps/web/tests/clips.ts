import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	ALL_FORMATS,
	BufferSource,
	BufferTarget,
	Conversion,
	EncodedPacketSink,
	Input,
	Mp4OutputFormat,
	Output
} from 'mediabunny';

/** A short clip or sound from tests/media. */
export const media = (name: string) => readFileSync(new URL(`./media/${name}`, import.meta.url));
export const MIME: Record<string, string> = {
	mp4: 'video/mp4',
	webm: 'video/webm',
	wav: 'audio/wav'
};
export const CLIP_SECONDS = 1.25;

/** A fixture clip the way phones save upright videos: the same pictures, with a note to turn them. */
export async function turnedClip(clip: 'webm' | 'mp4'): Promise<Buffer> {
	const input = new Input({
		source: new BufferSource(media(`clip.${clip}`)),
		formats: ALL_FORMATS
	});
	const target = new BufferTarget();
	const output = new Output({ format: new Mp4OutputFormat(), target });
	await (await Conversion.init({ input, output, video: { rotate: 90 } })).execute();
	return Buffer.from(target.buffer!);
}

/** Container, duration and tracks of a produced file, read in Node. */
export async function probe(data: Buffer) {
	const input = new Input({ source: new BufferSource(data), formats: ALL_FORMATS });
	const video = await input.getPrimaryVideoTrack();
	const audio = await input.getPrimaryAudioTrack();
	return {
		mime: (await input.getMimeType()).split(';')[0],
		duration: await input.computeDuration(),
		video: video
			? { codec: video.codec, width: video.displayWidth, height: video.displayHeight }
			: null,
		audio: audio ? { codec: audio.codec, channels: audio.numberOfChannels } : null
	};
}

/** The first encoded packets of each track, as base64. */
async function firstPackets(data: Buffer, count: number): Promise<Record<string, string[]>> {
	const input = new Input({ source: new BufferSource(data), formats: ALL_FORMATS });
	const out: Record<string, string[]> = {};
	for (const track of [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()]) {
		if (!track) continue;
		const list: string[] = [];
		for await (const packet of new EncodedPacketSink(track).packets()) {
			list.push(Buffer.from(packet.data).toString('base64'));
			if (list.length === count) break;
		}
		out[track.type] = list;
	}
	return out;
}

/** Whether each track of `out` starts with packets byte-identical to a run of `source`'s: copied, not re-encoded. */
export async function copiedFrom(out: Buffer, source: Buffer): Promise<Record<string, boolean>> {
	const ours = await firstPackets(out, 4);
	// A copy may start a packet or two later (e.g. without AAC's priming packets), never earlier.
	const theirs = await firstPackets(source, 12);
	return Object.fromEntries(
		Object.entries(ours).map(([type, list]) => {
			const from = theirs[type]?.indexOf(list[0]!) ?? -1;
			return [type, from >= 0 && list.every((p, i) => theirs[type]![from + i] === p)];
		})
	);
}

/** A fixture clip this browser can decode (open codecs first), or null when it has no usable decoder. */
export async function clipFor(page: Page): Promise<'webm' | 'mp4' | null> {
	return page.evaluate(async () => {
		if (typeof VideoDecoder === 'undefined' || typeof AudioDecoder === 'undefined') return null;
		const can = async (video: string, audio: string, rate: number) =>
			(await VideoDecoder.isConfigSupported({ codec: video, codedWidth: 320, codedHeight: 240 }))
				.supported &&
			(
				await AudioDecoder.isConfigSupported({
					codec: audio,
					sampleRate: rate,
					numberOfChannels: 2
				})
			).supported;
		if (await can('vp09.00.10.08', 'opus', 48000)) return 'webm';
		if (await can('avc1.42001f', 'mp4a.40.2', 48000)) return 'mp4';
		return null;
	});
}
