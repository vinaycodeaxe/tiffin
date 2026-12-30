import { phrase, renameFile, ToolError, type RunFn, type TFile, type UiMessage } from '@tiffin/core';
import { bool, makeFile, str } from '../lib/util';

const SAMPLE_RATE = 16000;

/** Decode any browser-playable audio/video track to 16 kHz mono PCM. */
async function decodeAudio(file: TFile): Promise<Float32Array> {
	const AC = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
	const ctx = new AC();
	let decoded: AudioBuffer;
	try {
		decoded = await ctx.decodeAudioData(await file.blob.arrayBuffer());
	} catch {
		throw new ToolError(phrase("Couldn't read the audio in “{name}”.", { name: file.name }), 'Try MP3, M4A, WAV, MP4 or WebM.');
	} finally {
		void ctx.close();
	}
	const length = Math.ceil(decoded.duration * SAMPLE_RATE);
	const offline = new OfflineAudioContext(1, Math.max(1, length), SAMPLE_RATE);
	const src = offline.createBufferSource();
	src.buffer = decoded;
	src.connect(offline.destination);
	src.start();
	const rendered = await offline.startRendering();
	return rendered.getChannelData(0);
}

function stamp(seconds: number, sep: ',' | '.'): string {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const h = Math.floor(ms / 3600000);
	const m = Math.floor((ms % 3600000) / 60000);
	const s = Math.floor((ms % 60000) / 1000);
	const pad = (n: number, w = 2) => String(n).padStart(w, '0');
	return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

export interface Segment {
	start: number;
	end: number;
	text: string;
}

export function toSrt(segments: Segment[]): string {
	return segments.map((s, i) => `${i + 1}\n${stamp(s.start, ',')} --> ${stamp(s.end, ',')}\n${s.text.trim()}\n`).join('\n');
}

export function toVtt(segments: Segment[]): string {
	return 'WEBVTT\n\n' + segments.map((s) => `${stamp(s.start, '.')} --> ${stamp(s.end, '.')}\n${s.text.trim()}\n`).join('\n');
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	// In a recipe, the video goes on to a step that makes a new one. Without room for that, this needn't start.
	if (bool(params.keep) && f.type.startsWith('video/')) {
		const { checkNewVideo } = await import('../lib/media');
		await checkNewVideo(f, ctx);
	}
	ctx.progress(0, 'Decoding audio on this device…');
	const audio = await decodeAudio(f);
	const minutes = audio.length / SAMPLE_RATE / 60;
	ctx.log(phrase('{minutes} min of audio', { minutes: minutes.toFixed(1) }));
	const model = `onnx-community/whisper-${str(params.model, 'tiny') === 'base' ? 'base' : 'tiny'}`;
	const lang = str(params.language, 'auto');
	const worker = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' });
	const abort = () => worker.terminate();
	ctx.signal.addEventListener('abort', abort, { once: true });
	try {
		const result = await new Promise<{ text: string; chunks: { timestamp: [number, number | null]; text: string }[] }>((resolve, reject) => {
			worker.onmessage = (e) => {
				const m = e.data as {
					type: string;
					fraction?: number;
					message?: UiMessage;
					stage?: 'prepare';
					lines?: { at: number; text: string }[];
					text?: string;
					chunks?: never[];
				};
				if (m.type === 'progress') ctx.progress(m.fraction ?? 0, m.message, m.stage);
				else if (m.type === 'words') ctx.show?.({ kind: 'words', lines: m.lines ?? [] });
				else if (m.type === 'done') resolve({ text: m.text ?? '', chunks: m.chunks ?? [] });
				else if (m.type === 'error') reject(new ToolError('Transcription failed.', m.message));
			};
			worker.onerror = (e) => reject(new ToolError('The speech engine stopped unexpectedly.', e.message));
			ctx.signal.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' })), { once: true });
			worker.postMessage(
				{
					audio,
					model,
					language: lang === 'auto' ? undefined : lang,
					task: bool(params.translate) ? 'translate' : 'transcribe',
					base: ctx.assetUrl(''),
					packs: ctx.packsUrl,
					threads: ctx.device.threads ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1
				},
				[audio.buffer]
			);
		});
		const segments: Segment[] = result.chunks.map((c, i, all) => ({
			start: c.timestamp[0] ?? 0,
			end: c.timestamp[1] ?? all[i + 1]?.timestamp[0] ?? (c.timestamp[0] ?? 0) + 2,
			text: c.text
		}));
		const text = result.text.trim();
		ctx.log(text ? phrase('Transcribed {value} words', { value: text.split(/\s+/).length }) : 'No speech detected.');
		const outputs = str(params.outputs, 'txt+srt');
		const out: TFile[] = [];
		if (outputs.includes('txt')) out.push(makeFile(renameFile(f.name, { ext: 'txt' }), 'text/plain', text + '\n'));
		if (outputs.includes('srt')) out.push(makeFile(renameFile(f.name, { ext: 'srt' }), 'application/x-subrip', toSrt(segments)));
		if (outputs === 'vtt') out.push(makeFile(renameFile(f.name, { ext: 'vtt' }), 'text/vtt', toVtt(segments)));
		if (bool(params.keep)) out.unshift(f);
		return out;
	} finally {
		ctx.signal.removeEventListener('abort', abort);
		worker.terminate();
	}
};
