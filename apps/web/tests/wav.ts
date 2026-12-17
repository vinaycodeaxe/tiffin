/** Read a channel of a 16-bit PCM WAV independently of the app's encoder. */
export function wavSamples(wav: Buffer, channel = 0) {
	let rate = 0;
	let channels = 1;
	for (let at = 12; at + 8 <= wav.length;) {
		const id = wav.toString('ascii', at, at + 4);
		const size = wav.readUInt32LE(at + 4);
		if (id === 'fmt ') {
			channels = wav.readUInt16LE(at + 10);
			rate = wav.readUInt32LE(at + 12);
			if (wav.readUInt16LE(at + 22) !== 16) throw new Error('Expected 16-bit WAV');
		} else if (id === 'data') {
			if (channel >= channels) throw new Error('Missing WAV channel');
			const frames = Math.floor(Math.min(size, wav.length - at - 8) / (2 * channels));
			const data = Float32Array.from(
				{ length: frames },
				(_, i) => wav.readInt16LE(at + 8 + 2 * (i * channels + channel)) / 32768
			);
			return { rate, channels, data };
		}
		at += 8 + size + (size & 1);
	}
	throw new Error('No WAV data');
}

/** Mono or stereo PCM16 with no metadata. */
export function makeWav(data: Float32Array, rate: number, right?: Float32Array): Buffer {
	const planes = right ? [data, right] : [data];
	const stride = planes.length * 2;
	const pcm = Buffer.alloc(data.length * stride);
	planes.forEach((p, c) =>
		p.forEach((v, i) =>
			pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * stride + c * 2)
		)
	);
	const h = Buffer.alloc(44);
	h.write('RIFF', 0);
	h.writeUInt32LE(36 + pcm.length, 4);
	h.write('WAVEfmt ', 8);
	h.writeUInt32LE(16, 16);
	h.writeUInt16LE(1, 20);
	h.writeUInt16LE(planes.length, 22);
	h.writeUInt32LE(rate, 24);
	h.writeUInt32LE(rate * stride, 28);
	h.writeUInt16LE(stride, 32);
	h.writeUInt16LE(16, 34);
	h.write('data', 36);
	h.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([h, pcm]);
}

export function crossings(data: Float32Array) {
	return data.reduce(
		(total, value, i) => total + Number(i > 0 && data[i - 1]! <= 0 && value > 0),
		0
	);
}
