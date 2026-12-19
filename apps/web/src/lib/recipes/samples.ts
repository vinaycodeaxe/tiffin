import type { TFile } from '@tiffin/core';

export type Example = 'logo' | 'csv' | 'photos' | 'pages';

async function png(
	name: string,
	width: number,
	height: number,
	draw: (g: OffscreenCanvasRenderingContext2D) => void
): Promise<TFile> {
	const canvas = new OffscreenCanvas(width, height);
	try {
		const g = canvas.getContext('2d');
		if (!g) throw new Error('Canvas unavailable');
		draw(g);
		const blob = await canvas.convertToBlob({ type: 'image/png' });
		return { name, type: blob.type, blob };
	} finally {
		canvas.width = canvas.height = 0;
	}
}

function notebook(name: string, colour: string) {
	return png(name, 480, 400, (g) => {
		const backdrop = g.createLinearGradient(0, 0, 480, 400);
		backdrop.addColorStop(0, '#f7ead3');
		backdrop.addColorStop(1, '#bbb6a9');
		g.fillStyle = backdrop;
		g.fillRect(0, 0, 480, 400);
		g.translate(240, 200);
		g.rotate(-0.15);
		g.shadowColor = '#44352d80';
		g.shadowBlur = 12;
		g.shadowOffsetY = 9;
		g.fillStyle = colour;
		g.beginPath();
		g.roundRect(-105, -136, 210, 272, 12);
		g.fill();
		g.shadowColor = 'transparent';
		g.fillStyle = '#00000033';
		g.fillRect(-89, -136, 4, 272);
		g.fillRect(70, -136, 10, 272);
		g.fillStyle = '#ffedb0';
		g.beginPath();
		g.arc(-8, -36, 40, 0, Math.PI * 2);
		g.fill();
		g.fillRect(-54, 33, 92, 4);
		g.fillRect(-40, 48, 64, 4);
	});
}

function note(name: string, title: string, lines: string[]) {
	return png(name, 800, 1100, (g) => {
		g.direction = 'ltr';
		g.textAlign = 'left';
		g.fillStyle = '#fff';
		g.fillRect(0, 0, 800, 1100);
		g.fillStyle = '#15436b';
		g.font = 'bold 54px sans-serif';
		g.fillText(title, 70, 145);
		g.fillStyle = '#152130';
		g.font = '34px sans-serif';
		lines.forEach((line, i) => g.fillText(line, 70, 260 + i * 61));
	});
}

/** Only draw the requested example, in memory, after a click. No precomputed results. */
export async function sampleFiles(example: Example, logo?: string): Promise<TFile[]> {
	switch (example) {
		case 'csv': {
			const type = 'text/csv';
			const csv = 'Ticket ID,Team Name\n0042, North \n0042,North\n,\n42, South \n';
			return [{ name: 'tickets.csv', type, blob: new Blob([csv], { type }) }];
		}
		case 'photos':
			return Promise.all([notebook('teal.png', '#08685e'), notebook('berry.png', '#a62248')]);
		case 'pages':
			return Promise.all([
				note('water.png', 'Water cycle', [
					'Sunlight warms lakes and oceans.',
					'Water evaporates into the air.',
					'Clouds form when vapour cools.',
					'Rain returns water to the ground.'
				]),
				note('plants.png', 'Plant growth', [
					'Roots absorb water from the soil.',
					'Leaves collect sunlight.',
					'Plants use this energy to make food.',
					'They release oxygen into the air.'
				])
			]);
		case 'logo': {
			const image = new Image();
			if (!logo) throw new Error("Couldn't prepare the sample");
			image.src = logo;
			await image.decode();
			return [
				await png('sample-logo.png', image.naturalWidth, image.naturalHeight, (g) =>
					g.drawImage(image, 0, 0)
				)
			];
		}
	}
}
