import type { PDFFont, PDFPage, PDFRef } from '@cantoo/pdf-lib';
import { OFFICE_TYPES, type TFile, type ToolMeta } from '@tiffin/core';
import { makeFile, u8Part } from '@tiffin/tools/lib/util';

/** Example files for “Try a sample”, made here when asked for: nothing to download, nothing kept. */
export const samples: Record<
	string,
	(tool: ToolMeta, signal: AbortSignal) => Promise<TFile[]>
> = {
	'image.to-svg': logo,
	'pdf.split': async () => [await handbook()],
	'pdf.to-powerpoint': async () => [await talk()],
	'pdf.print-colours': async () => {
		const { sampleSlides } = await import('@tiffin/tools/lib/pdf-samples');
		return [file('night-market-slides.pdf', PDF, await sampleSlides())];
	},
	'office.compress': async () => [await album()],
	'office.to-markdown': async () => {
		const { sampleGuide } = await import('@tiffin/tools/lib/office-samples');
		return [file('Stallholder guide.docx', OFFICE_TYPES.docx, sampleGuide())];
	},
	'pdf.whatsapp': async () => [await groupChat()],
	'media.split': drawnVideo
};

export async function sampleFiles(tool: ToolMeta, signal: AbortSignal): Promise<TFile[]> {
	const make = samples[tool.id];
	if (!make) throw new Error(`No sample for ${tool.id}`);
	return make(tool, signal);
}

/** The starter recipes' logo, as a picture. */
async function logo(): Promise<TFile[]> {
	const [recipes, { default: drawing }] = await Promise.all([
		import('#lib/recipes/samples.js'),
		import('#lib/recipes/sample-logo.svg')
	]);
	return recipes.sampleFiles('logo', drawing);
}

/** A short video, drawn in the tool's worker, which has the encoder. */
async function drawnVideo(tool: ToolMeta, signal: AbortSignal): Promise<TFile[]> {
	const { executor } = await import('#lib/engine/executor.js');
	const controller = new AbortController();
	const stop = () => controller.abort();
	signal.addEventListener('abort', stop, { once: true });
	// An encoder can get stuck. This stops its worker too.
	const timer = setTimeout(stop, 60_000);
	try {
		return await executor.run(
			tool,
			[],
			{ action: 'sample' },
			{ signal: controller.signal, onProgress: () => {}, onLog: () => {} }
		);
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', stop);
	}
}

const PDF = 'application/pdf';
const file = (name: string, type: string, bytes: Uint8Array) => makeFile(name, type, u8Part(bytes));

type Section = { title: string; pages: { heading: string; lines: string[] }[] };

const SECTIONS: Section[] = [
	{
		title: 'Welcome',
		pages: [
			{
				heading: 'Riverside Community Garden',
				lines: ['A handbook for new members', '', 'Sample document']
			},
			{
				heading: 'How to join',
				lines: [
					'1. Visit us on a Saturday morning.',
					'2. Choose a plot and sign the garden rules.',
					'3. Collect your gate key from the shed.'
				]
			}
		]
	},
	{
		title: 'Spring rota',
		pages: [
			{
				heading: 'Spring rota',
				lines: [
					'March - Prepare the beds',
					'April - Sow beans and squash',
					'May - Plant out and water daily'
				]
			},
			{
				heading: 'Tools and safety',
				lines: [
					'Clean every tool before you put it back.',
					'Wear gloves near the compost.',
					'Report a broken tool in the shed book.'
				]
			}
		]
	},
	{
		title: 'Harvest recipes',
		pages: [
			{
				heading: 'Tomato and basil soup',
				lines: [
					'1 kg ripe tomatoes, 2 onions, a handful of basil',
					'Roast, blend and serve with warm bread.'
				]
			}
		]
	}
];

/** Three short documents with a blank sheet between them, and a bookmark for each. */
async function handbook(): Promise<TFile> {
	const { PDFDocument, PDFHexString, PDFName, rgb, StandardFonts } =
		await import('@cantoo/pdf-lib');
	const doc = await PDFDocument.create();
	doc.setTitle('Riverside Community Garden');
	const body = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const [green, ink] = [rgb(0.1, 0.4, 0.28), rgb(0.12, 0.14, 0.16)];
	const write = (page: PDFPage, text: string, y: number, size: number, font: PDFFont) =>
		// pdf-text: ascii-only — the fixed sample lines above.
		page.drawText(text, { x: 56, y, size, font, color: font === bold ? green : ink });
	const marks: { title: string; page: PDFPage }[] = [];
	SECTIONS.forEach((section, i) => {
		if (i) doc.addPage([420, 595]);
		section.pages.forEach(({ heading, lines }, k) => {
			const page = doc.addPage([420, 595]);
			if (!k) marks.push({ title: section.title, page });
			page.drawRectangle({ x: 0, y: 575, width: 420, height: 20, color: green });
			write(page, heading, 505, 22, bold);
			lines.forEach((line, n) => write(page, line, 462 - n * 24, 13, body));
		});
	});
	const { context } = doc;
	const root = context.nextRef();
	const refs: PDFRef[] = marks.map(() => context.nextRef());
	marks.forEach(({ title, page }, i) => {
		const item = context.obj({ Title: PDFHexString.fromText(title), Parent: root });
		item.set(PDFName.of('Dest'), context.obj([page.ref, 'Fit']));
		if (i) item.set(PDFName.of('Prev'), refs[i - 1]!);
		if (refs[i + 1]) item.set(PDFName.of('Next'), refs[i + 1]!);
		context.assign(refs[i]!, item);
	});
	context.assign(root, context.obj({ First: refs[0]!, Last: refs.at(-1)!, Count: refs.length }));
	doc.catalog.set(PDFName.of('Outlines'), root);
	return file('garden-handbook.pdf', PDF, await doc.save());
}

/** A drawing of the garden, as a picture file. */
async function gardenPicture(width: number, height: number, type: string, quality?: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const paint = canvas.getContext('2d')!;
	const [w, h] = [width / 100, height / 100];
	const shape = (color: string, draw: () => void) => {
		paint.fillStyle = color;
		paint.beginPath();
		draw();
		paint.fill();
	};
	const sky = paint.createLinearGradient(0, 0, 0, height);
	sky.addColorStop(0, '#9fd3e8');
	sky.addColorStop(1, '#f7ecd0');
	paint.fillStyle = sky;
	paint.fillRect(0, 0, width, height);
	shape('#f6c445', () => paint.arc(80 * w, 22 * h, 9 * h, 0, 7));
	shape('#8dbf7a', () => paint.ellipse(28 * w, 78 * h, 60 * w, 26 * h, 0, 0, 7));
	shape('#5f9e5a', () => paint.ellipse(82 * w, 88 * h, 58 * w, 28 * h, 0, 0, 7));
	for (let i = 0; i < 6; i++) {
		const x = (10 + i * 15) * w;
		const y = (80 - (i % 2) * 4) * h;
		shape('#6b4a34', () => paint.rect(x, y - 14 * h, 1.2 * w, 16 * h));
		shape(i % 2 ? '#2f7d4a' : '#3f9a5a', () => paint.arc(x + 0.6 * w, y - 18 * h, 8 * h, 0, 7));
		shape('#d9483b', () => paint.arc(x + 2.4 * w, y - 17 * h, 1.6 * h, 0, 7));
	}
	const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
	canvas.width = canvas.height = 0;
	return new Uint8Array(await blob!.arrayBuffer());
}

/** Three slides of a talk, as they'd come out of a PDF export: headings, a list, a picture and a link. */
async function talk(): Promise<TFile> {
	const { PDFDocument, PDFName, PDFString, rgb, StandardFonts } = await import('@cantoo/pdf-lib');
	const doc = await PDFDocument.create();
	doc.setTitle('Grow food on a balcony');
	const body = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const [green, ink, cream] = [rgb(0.1, 0.4, 0.28), rgb(0.12, 0.14, 0.16), rgb(0.99, 0.97, 0.91)];
	const slide = (color = rgb(1, 1, 1)) => {
		const page = doc.addPage([960, 540]);
		page.drawRectangle({ x: 0, y: 0, width: 960, height: 540, color });
		const write = (text: string, x: number, y: number, size: number, font = body, tone = ink) =>
			// pdf-text: ascii-only — the fixed sample lines below.
			page.drawText(text, { x, y, size, font, color: tone });
		return { page, write };
	};

	const cover = slide(green);
	cover.write('Grow food on a balcony', 72, 300, 54, bold, rgb(1, 1, 1));
	cover.write('A 20-minute talk for new gardeners', 72, 250, 24, body, cream);
	cover.write('Sample presentation', 72, 60, 16, body, cream);

	const list = slide();
	list.write('Start with what is easy', 72, 440, 38, bold, green);
	const points = [
		['Mint and coriander are happy in the shade'],
		['Tomatoes need six hours of sun every day and a', 'pot at least 30 cm deep'],
		['Spinach is ready to pick after 40 days']
	];
	let y = 370;
	for (const lines of points) {
		list.page.drawCircle({ x: 80, y: y + 7, size: 4, color: green });
		for (const line of lines) {
			list.write(line, 98, y, 21);
			y -= 28;
		}
		y -= 14;
	}
	const picture = await doc.embedJpg(await gardenPicture(1200, 900, 'image/jpeg', 0.9));
	list.page.drawImage(picture, { x: 590, y: 150, width: 300, height: 225 });

	const end = slide(cream);
	end.write('Water a little, often', 72, 440, 38, bold, green);
	end.write('Push a finger into the soil. If it is dry two centimetres down, water', 72, 370, 21);
	end.write('until it runs out of the bottom of the pot. If not, wait a day.', 72, 342, 21);
	end.write('More pots die of too much water than too little.', 72, 280, 21, bold);
	const [address, x] = ['example.org/balcony', 72];
	end.write(address, x, 70, 18, body, rgb(0.05, 0.3, 0.7));
	const width = body.widthOfTextAtSize(address, 18);
	end.page.drawLine({
		start: { x, y: 67 },
		end: { x: x + width, y: 67 },
		thickness: 1,
		color: rgb(0.05, 0.3, 0.7)
	});
	const link = doc.context.register(
		doc.context.obj({
			Type: 'Annot',
			Subtype: 'Link',
			Rect: [x, 64, x + width, 88],
			Border: [0, 0, 0],
			A: { S: 'URI', URI: PDFString.of('https://example.org/balcony') }
		})
	);
	end.page.node.set(PDFName.of('Annots'), doc.context.obj([link]));
	return file('balcony-garden-talk.pdf', PDF, await doc.save());
}

/** A presentation with pictures much larger than a slide, as cameras and screenshots make them. */
async function album(): Promise<TFile> {
	const { PPTX_MIME, writePptx } = await import('@tiffin/tools/lib/pptx');
	const line = (text: string, size: number, color: string, bold = false) => ({
		runs: [{ text, size, font: 'Arial', color, bold }]
	});
	const slide = async (title: string, note: string, type: 'image/jpeg' | 'image/png') => ({
		background: { color: '#fdf7e8' },
		items: [
			{
				kind: 'text' as const,
				x: 60,
				y: 40,
				w: 840,
				h: 50,
				title: true,
				paragraphs: [line(title, 36, '#1a6647', true)]
			},
			{
				kind: 'picture' as const,
				x: 60,
				y: 120,
				w: 480,
				h: 360,
				alt: 'A drawing of a garden with fruit trees',
				image: { type, data: await gardenPicture(4000, 3000, type, 0.97) }
			},
			{
				kind: 'text' as const,
				x: 580,
				y: 130,
				w: 320,
				h: 60,
				paragraphs: [line(note, 20, '#1f2428')]
			}
		]
	});
	const bytes = writePptx({
		width: 960,
		height: 540,
		title: 'Garden album',
		slides: [
			await slide('The garden in June', 'A photo at camera size', 'image/jpeg'),
			await slide('The same view', 'A picture saved as PNG', 'image/png')
		]
	});
	return file('garden-album.pptx', PPTX_MIME, bytes);
}

/** A short group chat as an iPhone exports it, with a picture. The people and the number are made up. */
async function groupChat(): Promise<TFile> {
	const { writeZip } = await import('@tiffin/tools/lib/zip');
	const mark = '\u200e';
	const lines = [
		`[06/06/26, 6:02:11\u202fPM] Garden club: ${mark}Messages and calls are end-to-end encrypted.`,
		`[06/06/26, 6:02:11\u202fPM] Garden club: ${mark}Meera created this group`,
		'[06/06/26, 6:04:30\u202fPM] Meera: Hello everyone! 🌱 Planting day is this Saturday.',
		'Please bring:',
		'- gloves',
		'- a bottle of water 💧',
		'[06/06/26, 6:06:02\u202fPM] Arjun: नमस्ते! मैं टमाटर और मिर्च के पौधे लाऊँगा 🍅🌶️',
		`${mark}[06/06/26, 6:07:45\u202fPM] Meera: ${mark}<attached: 00000005-PHOTO-2026-06-06-18-07-45.jpg>`,
		'[06/06/26, 6:08:10\u202fPM] Meera: This is how the beds look today',
		'[06/06/26, 6:15:00\u202fPM] ~\u00a0+1 202-555-0123: Can my daughter join? She loves gardening 😊',
		'[06/06/26, 6:16:20\u202fPM] Arjun: Of course 👍🏽',
		`[14/06/26, 9:12:00\u202fAM] Meera: The seedlings are up! Thank you all 💚 ${mark}<This message was edited>`,
		`${mark}[14/06/26, 9:20:31\u202fAM] Arjun: ${mark}audio omitted`
	];
	const photo = await gardenPicture(1200, 900, 'image/jpeg', 0.85);
	const blob = await writeZip(
		[
			makeFile('_chat.txt', 'text/plain', lines.join('\r\n')),
			file('00000005-PHOTO-2026-06-06-18-07-45.jpg', 'image/jpeg', photo)
		],
		{ level: 'store' }
	);
	return makeFile('WhatsApp Chat - Garden club.zip', 'application/zip', blob);
}
