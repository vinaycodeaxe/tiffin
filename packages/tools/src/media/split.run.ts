import { phrase, messageDetail, renameFile, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import type { Input, InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { CONTAINERS, containerFor, expectedSize, formatTime, openMedia, openOutput, outputFormat, transcode, type Container, type Mediabunny } from '../lib/media';
import { exactCuts, partsOf, quickCuts, splitChoice, type KeyFrames } from '../lib/split-plan';
import { placeFor, type Place } from '../lib/result-file';
import { makeFile, throwIfAborted } from '../lib/util';
import { sampleClip } from './sample-clip';

interface Film {
	input: Input;
	video: InputVideoTrack;
	audio: InputAudioTrack | null;
}

/**
 * One part as it was encoded, from a key frame on. A fast trim would lead in with sound from the part before, for
 * the decoder to settle (0.4 s for Opus), holding back the picture in WebM. Here each sound packet is in one part.
 */
async function copyPart(M: Mediabunny, { input, video, audio }: Film, container: Container, span: { start: number; end: number }, to: { bytes: number; place: Place }, strip: boolean, ctx: RunContext) {
	const file = await openOutput(M, container, to.bytes, ctx, to.place);
	const output = new M.Output({ format: file.format, target: file.target });
	const cancel = () => void output.cancel();
	ctx.signal.addEventListener('abort', cancel);
	try {
		const picture = await M.Conversion.init({
			input,
			output,
			tracks: 'primary',
			composable: true,
			audio: { discard: true },
			trim: span,
			copy: { mode: 'forced', boundaryPolicy: 'expand', shiftTolerance: Infinity },
			showWarnings: false
		});
		if (!picture.utilizedTracks.length) throw new ToolError('This video can’t be cut without re-encoding.', 'Choose Exact instead.');
		const sound = audio && new M.EncodedAudioPacketSource((await audio.getCodec())!);
		if (sound) output.addAudioTrack(sound);
		if (!strip) {
			const tags = { ...(await input.getMetadataTags()) };
			delete tags.creationTime;
			output.setMetadataTags(tags);
		}
		await output.start();
		await Promise.all([
			picture.execute(),
			(async () => {
				if (!audio || !sound) return;
				const packets = new M.EncodedPacketSink(audio);
				const decoderConfig = (await audio.getDecoderConfig()) ?? undefined;
				const from = (await packets.getPacket(span.start)) ?? (await packets.getFirstPacket());
				if (from)
					for await (const packet of packets.packets(from)) {
						if (packet.timestamp >= span.end) break;
						if (packet.timestamp >= span.start) await sound.add(packet.clone({ timestamp: packet.timestamp - span.start }), { decoderConfig });
					}
				sound.close();
			})()
		]);
		await output.finalize();
		return await file.finish();
	} catch (error) {
		if (output.state !== 'finalized') await output.cancel();
		await file.discard();
		throw error;
	} finally {
		ctx.signal.removeEventListener('abort', cancel);
	}
}

export const run: RunFn = async (files, params, ctx) => {
	if (params.action === 'sample') return [await sampleClip(await import('mediabunny'), ctx)];
	const f = files[0]!;
	const choice = splitChoice(params);
	const exact = params.method === 'exact';
	const strip = params.strip !== false;
	const { M, input } = await openMedia(f);
	try {
		const video = await input.getPrimaryVideoTrack();
		if (!video) throw new ToolError(phrase('“{name}” has no video.', { name: f.name }), 'To cut a sound file, use “Trim video & audio”.');
		const audio = await input.getPrimaryAudioTrack();
		const container = containerFor(await input.getMimeType(), true);
		const start = Math.max(0, await input.getFirstTimestamp());
		const duration = (await input.computeDuration()) - start;
		const packets = new M.EncodedPacketSink(video);
		const verify = { verifyKeyPackets: true };
		const keys: KeyFrames = {
			before: async (time) => {
				const key = await packets.getKeyPacket(start + time, verify);
				return key && key.timestamp - start;
			},
			after: async (time) => {
				const key = await packets.getKeyPacket(start + time, verify);
				const next = key ? await packets.getNextKeyPacket(key, verify) : await packets.getFirstKeyPacket(verify);
				return next && next.timestamp - start;
			}
		};
		const wanted = exactCuts(duration, choice);
		let cuts = wanted;
		let copies = !exact;
		if (exact) {
			// Cuts that already fall on key frames lose nothing by copying. Otherwise every part gets the same format.
			const found = await Promise.all(cuts.map((cut) => keys.before(cut + 0.0005)));
			copies = found.every((key, i) => key !== null && Math.abs(key - cuts[i]!) < 0.001);
		} else cuts = await quickCuts(duration, choice, keys);
		const holds = outputFormat(M, container).getSupportedCodecs();
		const [picture, sound] = [await video.getCodec(), audio ? await audio.getCodec() : null];
		// A file type that can't be written back as it is (such as MPEG-TS with rarer codecs) becomes an MP4.
		if (!picture || !holds.includes(picture) || (audio && (!sound || !holds.includes(sound)))) copies = false;

		const parts = partsOf(duration, cuts);
		const meet = async (cut: number) => {
			// Copied parts meet at the key frame's own time. The sum can miss it by a hair, and then both parts show the same pictures.
			const key = copies ? await packets.getKeyPacket(start + cut + 0.0005, verify) : null;
			return key?.timestamp ?? start + cut;
		};
		const edges = [start, ...(await Promise.all(cuts.map(meet))), Infinity];
		// Room for all of them, before the first one.
		const all = copies ? f.blob.size : await expectedSize(f, { container, video: { forceTranscode: true } });
		const { ext, mime } = CONTAINERS[container];
		const place = await placeFor(all, ext, ctx);
		const digits = Math.max(2, String(parts.length).length);
		const out: TFile[] = [];
		for (const i of parts.keys()) {
			throwIfAborted(ctx.signal);
			const last = i === parts.length - 1;
			const progress: [number, number] = [i / parts.length, (i + 1) / parts.length];
			let blob: Blob;
			if (copies) {
				ctx.progress(progress[0], phrase('Part {index} of {count}', { index: i + 1, count: parts.length }));
				try {
					const { start: from, end } = parts[i]!;
					const to = { bytes: (all * (end - from)) / duration, place };
					blob = await copyPart(M, { input, video, audio }, container, { start: edges[i]!, end: edges[i + 1]! }, to, strip, ctx);
				} catch (error) {
					throwIfAborted(ctx.signal);
					if (error instanceof ToolError) throw error;
					throw new ToolError(
						phrase('Splitting “{name}” failed: {value}', { name: f.name, value: phrase(messageDetail(error)) }),
						'The file may be damaged. Try Exact, which rebuilds the video.'
					);
				}
			} else {
				const trim = { ...(i ? { start: edges[i]! } : {}), ...(last ? {} : { end: edges[i + 1]! }) };
				({ blob } = await transcode(f, { container, video: { forceTranscode: true }, trim, stripTags: strip, progress, place }, ctx));
			}
			out.push(makeFile(renameFile(f.name, { ext, suffix: `part-${String(i + 1).padStart(digits, '0')}` }), mime, blob));
		}

		if (parts.length === 1)
			ctx.log(phrase('{name}: {duration} long, so it stays in one part.', { name: f.name, duration: formatTime(duration) }));
		else ctx.log(phrase('{name}: {count} parts{value}', { name: f.name, count: parts.length, value: copies ? phrase(', no re-encoding') : '' }));
		const longer = 'seconds' in choice ? parts.filter((p) => p.end - p.start > choice.seconds + 0.51).length : 0;
		if (longer)
			ctx.log(
				phrase('{count} part(s) are longer than {seconds} s: this video has no closer place to cut quickly. Choose Exact for precise parts.', {
					count: longer,
					seconds: 'seconds' in choice ? choice.seconds : 0
				})
			);
		else if ('parts' in choice && parts.length < choice.parts)
			ctx.log('This video has too few places to cut quickly, so there are fewer parts. Choose Exact for the full number.');
		else if (cuts.some((cut, i) => Math.abs(cut - (wanted[i] ?? cut)) > 0.05))
			ctx.log('Some parts start slightly early, at the nearest place that needs no re-encoding.');
		return out;
	} finally {
		input.dispose();
	}
};
