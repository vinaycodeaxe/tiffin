import type { TFile } from '@tiffin/core';

/** An evening landscape drawn on request, so there's something to try without a file. */
export async function samplePicture(width = 3600, height = 2400): Promise<TFile> {
	const canvas = new OffscreenCanvas(width, height);
	const g = canvas.getContext('2d')!;
	const sky = g.createLinearGradient(0, 0, 0, height * 0.75);
	sky.addColorStop(0, '#27396b');
	sky.addColorStop(0.55, '#d1707a');
	sky.addColorStop(1, '#ffd391');
	g.fillStyle = sky;
	g.fillRect(0, 0, width, height);
	g.fillStyle = '#fff1c9';
	g.beginPath();
	g.arc(width * 0.68, height * 0.5, height * 0.11, 0, Math.PI * 2);
	g.fill();
	const hills: [string, number, number, number][] = [
		['#7c5273', 0.62, 0.07, 1.7],
		['#4a3f63', 0.72, 0.06, 2.6],
		['#25304a', 0.84, 0.05, 3.4]
	];
	for (const [colour, level, swing, waves] of hills) {
		g.fillStyle = colour;
		g.beginPath();
		g.moveTo(0, height);
		for (let i = 0; i <= 120; i++) {
			const t = i / 120;
			const y = level + swing * Math.sin(t * waves * Math.PI + waves) * Math.cos(t * 5 + level * 9);
			g.lineTo(t * width, y * height);
		}
		g.lineTo(width, height);
		g.fill();
	}
	const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
	return { name: 'evening.jpg', type: 'image/jpeg', blob };
}
