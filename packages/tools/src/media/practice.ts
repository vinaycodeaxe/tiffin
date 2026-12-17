import { pcmWav } from '../lib/wav';

/** An original, fixed score. Each row gates one band of quiet partials, highest first. */
export function practiceRecording(): Blob {
	const score = [
		'.#####...####..#...#...###..',
		'.#......#......#...#..#...#.',
		'.#......#......#...#..#...#.',
		'.####...#......#####..#...#.',
		'.#......#......#...#..#...#.',
		'.#......#......#...#..#...#.',
		'.#####...####..#...#...###..'
	];
	const rate = 12000;
	const beat = 1800;
	const samples = new Float32Array(beat * score[0]!.length);
	for (const [row, notes] of score.entries()) {
		for (let bin = 392 - row * 50; bin <= 428 - row * 50; bin += 2) {
			const step = 2 * Math.PI * bin / 1024;
			for (let i = 0; i < samples.length; i++) {
				const note = Math.floor(i / beat);
				if (notes[note] !== '#') continue;
				const at = i % beat;
				const attack = notes[note - 1] === '#' ? 1 : at / 120;
				const release = notes[note + 1] === '#' ? 1 : (beat - at) / 120;
				samples[i] = samples[i]! + 0.005 * Math.min(1, attack, release) * Math.sin(i * step + bin * bin);
			}
		}
	}
	return new Blob([pcmWav([samples], rate)], { type: 'audio/wav' });
}
