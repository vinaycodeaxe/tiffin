/** Small invented PDFs for "Try a sample", made on the spot so that they add nothing to the download. All of their text is written here. */
import { PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames, rgb, StandardFonts, type PDFFont, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';

const n = PDFName.of;
const NAVY = rgb(0.05, 0.08, 0.2);
const INK = rgb(0.13, 0.15, 0.2);
const SOFT = rgb(0.42, 0.45, 0.52);
const WHITE = rgb(1, 1, 1);
const TEAL = rgb(0.18, 0.78, 0.74);
const AMBER = rgb(1, 0.76, 0.3);
const CORAL = rgb(0.96, 0.45, 0.42);
const LEAF = rgb(0.12, 0.45, 0.3);

interface Sheet {
	doc: PDFDocument;
	body: PDFFont;
	bold: PDFFont;
}

async function sheet(title: string): Promise<Sheet> {
	const doc = await PDFDocument.create({ updateMetadata: false });
	doc.setTitle(title);
	return { doc, body: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
}

/** A made-up landscape: enough tones to count as a photo. */
function photo(doc: PDFDocument): PDFRef {
	const width = 240;
	const height = 160;
	const data = new Uint8Array(width * height * 3);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const grain = ((x * 7919 + y * 104729) % 17) - 8;
			const sun = Math.max(0, 1 - Math.hypot(x - 178, y - 46) / 34);
			const hill = y > 96 + 16 * Math.sin(x / 26) + 6 * Math.sin(x / 9);
			const near = y > 124 + 10 * Math.sin(x / 40 + 2);
			const depth = y / height;
			const colour = near ? [38 + depth * 20, 84 + depth * 30, 52] : hill ? [86, 128 - depth * 20, 104] : [120 + depth * 130 + sun * 130, 150 + depth * 50 + sun * 90, 205 - depth * 60 + sun * 30];
			for (let k = 0; k < 3; k++) data[(y * width + x) * 3 + k] = Math.min(255, Math.max(0, colour[k]! + grain));
		}
	}
	return doc.context.register(doc.context.flateStream(data, { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
}

/** Slides on dark backgrounds, with a gradient, a chart, a photo and one light page. */
export async function sampleSlides(): Promise<Uint8Array> {
	const { doc, body, bold } = await sheet('Night market plan');
	const size: [number, number] = [960, 540];
	const heading = (page: PDFPage, text: string) => page.drawText(text, { x: 64, y: 440, size: 38, font: bold, color: WHITE }); // pdf-text: latin-only

	const cover = doc.addPage(size);
	const gradient = doc.context.obj({
		ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 960, 540], Extend: [true, true],
		Function: { FunctionType: 2, Domain: [0, 1], C0: [0.04, 0.06, 0.18], C1: [0.32, 0.12, 0.4], N: 1 }
	});
	cover.node.set(PDFName.Resources, doc.context.obj({ Shading: { Dusk: gradient } }));
	cover.pushOperators(PDFOperator.of(PDFOperatorNames.ShadingFill, [n('Dusk')]));
	cover.drawText('Night market plan', { x: 64, y: 280, size: 60, font: bold, color: WHITE });
	cover.drawText('Canal Street, first Fridays from May', { x: 66, y: 232, size: 24, font: body, color: TEAL });
	cover.drawRectangle({ x: 66, y: 200, width: 120, height: 5, color: AMBER });

	const list = doc.addPage(size);
	list.drawRectangle({ x: 0, y: 0, width: 960, height: 540, color: NAVY });
	heading(list, 'What is new this year');
	for (const [i, [name, detail]] of [['Forty stalls', 'up from twenty-six'], ['Live music', 'two small stages'], ['Free water', 'three refill points'], ['Late buses', 'every ten minutes until one']].entries()) {
		const y = 350 - i * 62;
		list.drawCircle({ x: 76, y: y + 8, size: 7, color: AMBER });
		list.drawText(name!, { x: 100, y, size: 26, font: bold, color: TEAL }); // pdf-text: latin-only
		list.drawText(detail!, { x: 270, y, size: 22, font: body, color: rgb(0.86, 0.88, 0.95) }); // pdf-text: latin-only
	}
	list.node.normalize();
	list.node.setXObject(n('Hills'), photo(doc));
	list.pushOperators(
		PDFOperator.of(PDFOperatorNames.PushGraphicsState),
		PDFOperator.of(PDFOperatorNames.ConcatTransformationMatrix, [270, 0, 0, 180, 640, 170].map((v) => doc.context.obj(v))),
		PDFOperator.of(PDFOperatorNames.DrawObject, [n('Hills')]),
		PDFOperator.of(PDFOperatorNames.PopGraphicsState)
	);

	const chart = doc.addPage(size);
	chart.drawRectangle({ x: 0, y: 0, width: 960, height: 540, color: rgb(0.11, 0.11, 0.13) });
	heading(chart, 'Visitors by month');
	for (let i = 0; i <= 4; i++) {
		chart.drawLine({ start: { x: 110, y: 90 + i * 72 }, end: { x: 890, y: 90 + i * 72 }, thickness: 1, color: rgb(0.32, 0.33, 0.38) });
		chart.drawText(i ? `${i * 2}k` : '0', { x: 66, y: 84 + i * 72, size: 18, font: body, color: rgb(0.7, 0.72, 0.78) }); // pdf-text: ascii-only
	}
	for (const [i, [month, value]] of ([['May', 3.1], ['Jun', 4.4], ['Jul', 6.8], ['Aug', 7.4], ['Sep', 5.2]] as const).entries()) {
		chart.drawRectangle({ x: 150 + i * 150, y: 90, width: 80, height: value * 36, color: [TEAL, AMBER, CORAL, TEAL, AMBER][i]! });
		chart.drawText(month, { x: 170 + i * 150, y: 58, size: 20, font: body, color: WHITE }); // pdf-text: latin-only
	}

	const table = doc.addPage(size);
	table.drawText('Budget', { x: 64, y: 440, size: 38, font: bold, color: INK });
	table.drawRectangle({ x: 64, y: 350, width: 832, height: 46, color: rgb(0.16, 0.24, 0.52) });
	for (const [row, cells] of [['Item', 'Planned', 'Spent'], ['Lighting', '2,400', '2,315'], ['Stages', '3,900', '4,120'], ['Water points', '650', '610'], ['Signs', '480', '455']].entries()) {
		const y = 366 - row * 48;
		if (row && row % 2 === 0) table.drawRectangle({ x: 64, y: y - 16, width: 832, height: 46, color: rgb(0.9, 0.92, 0.98) });
		for (const [column, text] of cells.entries()) table.drawText(text, { x: [84, 520, 720][column]!, y, size: 20, font: row ? body : bold, color: row ? INK : WHITE }); // pdf-text: latin-only
	}
	return doc.save();
}

const CHAPTERS: [title: string, text: string][] = [
	['Welcome', 'The Willow Lane garden opened its gates in March with forty-two plots, a shared shed and a long waiting list. This short report looks back on the year.'],
	['Plots and people', 'Every plot was in use by June. Eleven new members joined, and nine plots were split so that more people could grow something of their own.'],
	['Water and soil', 'Two rain tanks went in behind the shed. Together they covered most of the watering until the dry weeks of August, when the mains tap was used on six evenings.'],
	['Harvest table', 'Members weighed what they gave to the community kitchen: 214 kg of vegetables, 38 kg of fruit and enough herbs to fill the drying rack twice.'],
	['Money', 'Plot fees brought in 1,260 and the seed sale 415. The largest costs were timber for raised beds and a new lock for the gate.'],
	['Next year', 'The plan is to mend the north fence, add a bench under the pear tree and hold two open days. Volunteers are welcome at any time.']
];

/** A six-page report. Bookmarks point at its chapters when wanted. */
export async function sampleReport(bookmarks = false): Promise<Uint8Array> {
	const { doc, body, bold } = await sheet('Willow Lane garden report');
	const pages = CHAPTERS.map(([title, text], i) => {
		const page = doc.addPage([420, 595]);
		page.drawRectangle({ x: 0, y: 560, width: 420, height: 35, color: LEAF });
		page.drawText('Willow Lane garden', { x: 40, y: 572, size: 11, font: bold, color: WHITE });
		page.drawText(title, { x: 40, y: 500, size: 24, font: bold, color: INK }); // pdf-text: latin-only
		page.drawText(text, { x: 40, y: 466, size: 12, lineHeight: 18, maxWidth: 340, font: body, color: INK }); // pdf-text: latin-only
		page.drawText(`${i + 1}`, { x: 206, y: 30, size: 10, font: body, color: SOFT }); // pdf-text: ascii-only
		return page;
	});
	if (bookmarks) {
		const { context } = doc;
		const outlines = context.nextRef();
		const refs = CHAPTERS.map(() => context.nextRef());
		for (const [i, [title]] of CHAPTERS.entries()) {
			const item = context.obj({ Title: PDFHexString.fromText(title), Parent: outlines, Dest: [pages[i]!.ref, 'XYZ', null, 540, null] });
			if (i) item.set(n('Prev'), refs[i - 1]!);
			if (refs[i + 1]) item.set(n('Next'), refs[i + 1]!);
			context.assign(refs[i]!, item);
		}
		context.assign(outlines, context.obj({ Type: 'Outlines', First: refs[0]!, Last: refs.at(-1)!, Count: refs.length }));
		doc.catalog.set(n('Outlines'), outlines);
	}
	return doc.save();
}

/** The report as an interrupted download would leave it, with the end of one page overwritten as well. */
export async function sampleDamagedPdf(): Promise<Uint8Array> {
	const doc = await PDFDocument.load(await sampleReport(), { updateMetadata: false });
	const whole = await doc.save({ useObjectStreams: false });
	let text = '';
	for (let i = 0; i < whole.length; i += 8192) text += String.fromCharCode(...whole.subarray(i, i + 8192));
	const content = /\/Contents \[? ?(\d+) 0 R/.exec(text.slice(text.lastIndexOf('/Type /Page\n')))?.[1];
	const start = text.indexOf('stream', text.indexOf(`\n${content} 0 obj`));
	const end = text.indexOf('endstream', start);
	const damaged = whole.slice(0, text.lastIndexOf('xref\n', text.lastIndexOf('trailer')));
	if (content && start > 0) damaged.fill(0, start + Math.round((end - start) * 0.77), end - 2);
	return damaged;
}

/** A two-page letter without any heading of its own. */
export async function sampleLetter(): Promise<Uint8Array> {
	const { doc, body } = await sheet('Letter to the council');
	const write = (page: PDFPage, y: number, lines: string[]) => {
		for (const line of lines) {
			const drawn = Math.max(1, Math.ceil(body.widthOfTextAtSize(line, 11.5) / 455));
			page.drawText(line, { x: 70, y, size: 11.5, lineHeight: 17, maxWidth: 455, font: body, color: INK }); // pdf-text: latin-only
			y -= drawn * 17 + 12;
		}
	};
	write(doc.addPage([595, 842]), 650, [
		'14 May', 'Dear councillors,', 'Our night market has run on Canal Street for three summers. Last year it brought about twenty-seven thousand visitors to the street, and the shops nearby told us that Friday was their best evening of the week.',
		'We would like to ask for the road to be closed from five in the afternoon until midnight on the first Friday of each month from May to September.',
		'We have spoken to the bus company, the residents’ group and the fire station. Their notes are on the next page, with the times each of them asked for.', 'We are happy to come and answer questions at your next meeting.'
	]);
	write(doc.addPage([595, 842]), 650, [
		'Bus company: move the stop to Mill Road after four o’clock.', 'Residents’ group: keep the side gate open, and stop the music at half past ten.', 'Fire station: leave a four-metre lane in the middle of the street at all times.',
		'With thanks and kind regards,', 'Ines Varga', 'Canal Street Night Market'
	]);
	return doc.save();
}

/** Stationery to go under the letter: a full first page and a plainer one for the pages after it. */
export async function sampleLetterhead(): Promise<Uint8Array> {
	const { doc, body, bold } = await sheet('Letterhead');
	const first = doc.addPage([595, 842]);
	first.drawRectangle({ x: 0, y: 742, width: 595, height: 100, color: NAVY });
	first.drawCircle({ x: 92, y: 792, size: 22, color: AMBER });
	first.drawCircle({ x: 101, y: 798, size: 18, color: NAVY });
	first.drawText('Canal Street Night Market', { x: 132, y: 792, size: 20, font: bold, color: WHITE });
	first.drawText('First Fridays, May to September', { x: 132, y: 772, size: 11, font: body, color: TEAL });
	first.drawLine({ start: { x: 70, y: 62 }, end: { x: 525, y: 62 }, thickness: 1, color: AMBER });
	first.drawText('9 Canal Street  ·  hello@nightmarket.example  ·  555 0134', { x: 70, y: 44, size: 9, font: body, color: SOFT });
	const next = doc.addPage([595, 842]);
	next.drawRectangle({ x: 0, y: 822, width: 595, height: 20, color: NAVY });
	next.drawText('Canal Street Night Market', { x: 70, y: 44, size: 9, font: body, color: SOFT });
	return doc.save();
}

/** A sign-up sheet with lines and boxes, but no fields to fill in yet. */
export async function sampleSignUp(): Promise<Uint8Array> {
	const { doc, body, bold } = await sheet('Volunteer sign-up');
	const page = doc.addPage([595, 842]);
	page.drawText('Volunteer sign-up', { x: 60, y: 760, size: 26, font: bold, color: LEAF });
	page.drawText('Willow Lane garden, open day on 21 June', { x: 60, y: 738, size: 12, font: body, color: SOFT });
	const label = (text: string, y: number) => page.drawText(text, { x: 60, y, size: 11, font: bold, color: INK }); // pdf-text: latin-only
	const box = (y: number, height = 26, x = 60, width = 475) => page.drawRectangle({ x, y, width, height, borderColor: SOFT, borderWidth: 0.75 });
	label('Your name', 700);
	box(666);
	label('Email or phone', 636);
	box(602);
	label('When can you help?', 572);
	for (const [i, text] of ['Morning', 'Afternoon', 'All day'].entries()) {
		page.drawCircle({ x: 68 + i * 130, y: 552, size: 7, borderColor: SOFT, borderWidth: 0.75 });
		page.drawText(text, { x: 82 + i * 130, y: 548, size: 11, font: body, color: INK }); // pdf-text: latin-only
	}
	label('I would like to', 516);
	for (const [i, text] of ['Serve tea', 'Show visitors round', 'Set up tables'].entries()) {
		box(488, 14, 60 + i * 150, 14);
		page.drawText(text, { x: 82 + i * 150, y: 491, size: 11, font: body, color: INK }); // pdf-text: latin-only
	}
	label('T-shirt size', 456);
	box(422, 26, 60, 160);
	label('Anything we should know?', 392);
	box(280, 98);
	return doc.save();
}
