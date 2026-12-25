import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkJpeg } from '../src/lib/jpeg-check';

const load = (kind: string) => new Uint8Array(readFileSync(new URL(`./fixtures/jpeg/${kind}.jpg`, import.meta.url)));

describe('checking JPEGs', () => {
	it.each(['baseline', 'progressive', 'restarts'])('tells a whole picture from one with a part missing or overwritten (%s)', (kind) => {
		const sound = load(kind);
		expect(checkJpeg(sound)).toBe('whole');
		// Bytes in front of the picture and after it do no harm.
		expect(checkJpeg(Uint8Array.from([13, 10, ...sound, 0, 0, 13, 10]))).toBe('whole');
		const from = sound.findIndex((byte, i) => byte === 0xff && sound[i + 1] === 0xda) + 14;
		const wrong: string[] = [];
		for (let at = from; at < sound.length - 40; at += 30) {
			if (checkJpeg(sound.slice(0, at)) !== 'damaged') wrong.push(`ends at ${at}`);
			if (checkJpeg(Uint8Array.from([...sound.slice(0, at), ...sound.slice(-2)])) !== 'damaged') wrong.push(`ends at ${at} with an end mark`);
			if (checkJpeg(sound.slice().fill(0, at, sound.length - 2)) !== 'damaged') wrong.push(`zeros from ${at}`);
		}
		expect(wrong).toEqual([]);
	});

	it('leaves rare kinds alone and copes with anything', () => {
		const lossless = load('baseline');
		lossless[lossless.findIndex((byte, i) => byte === 0xff && lossless[i + 1] === 0xc0) + 1] = 0xc3;
		expect(checkJpeg(lossless)).toBe('unknown');
		for (const data of [[], [0xff], [0xff, 0xd8], [0xff, 0xd8, 0xff, 0xd9], [0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1], [0x47, 0x49, 0x46]]) expect(checkJpeg(Uint8Array.from(data))).toBe('damaged');
	});
});
