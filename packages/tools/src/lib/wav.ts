/** 16-bit PCM WAV, interleaved in source channel order. */
export function pcmWav(planes: Float32Array[], rate: number): Uint8Array<ArrayBuffer> {
	const frames = planes[0]!.length;
	const stride = 2 * planes.length;
	const bytes = new Uint8Array(44 + frames * stride);
	const view = new DataView(bytes.buffer);
	const text = (offset: number, s: string) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + frames * stride, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, planes.length, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * stride, true);
	view.setUint16(32, stride, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, frames * stride, true);
	for (const [channel, samples] of planes.entries()) {
		for (let i = 0; i < frames; i++) {
			const s = Math.max(-1, Math.min(1, samples[i]!));
			view.setInt16(44 + i * stride + 2 * channel, s < 0 ? s * 0x8000 : s * 0x7fff, true);
		}
	}
	return bytes;
}
