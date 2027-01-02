import { phrase, uiLabel, type Params, type UiMessage } from '@tiffin/core';

/**
 * Pages that open a tool with a size already set, for the limits that most people search for ("compress pdf to 100kb").
 *
 * Search engines treat pages that differ only in a number as spam, and they help nobody. So each has results and advice of
 * its own, measured with the tool on real photos and scans. Measure again when a compressor changes, and add a size only
 * with results that say something new.
 */
export interface ExactSize {
	/** The tool that the page opens, with these settings. */
	tool: 'image.compress' | 'pdf.compress';
	params: Params;
	/** For search engines, in English. In other languages the page shows its name. */
	searchTitle: string;
	name: UiMessage;
	lead: UiMessage;
	/** What to expect. Search results show it below the title. */
	answer: UiMessage;
	fits: UiMessage;
	head?: UiMessage[];
	rows: [first: UiMessage, ...rest: UiMessage[]][];
	note: UiMessage;
	steps: UiMessage[];
	limits?: UiMessage[];
	faq: { q: UiMessage; a: UiMessage }[];
}

const BYTES = uiLabel(
	'100 KB means at most 100,000 bytes here, so the file also fits a form that counts 1,024 bytes per KB.'
);

const pixels = ([width, height]: [number, number]) =>
	phrase('About {width} × {height} pixels', { width, height });

interface Photo {
	kb: number;
	searchTitle: string;
	answer: UiMessage;
	/** What becomes of a passport-size photo and of a photographed page. */
	passport: UiMessage;
	page: UiMessage;
	/** The middle of three portraits and of four street and market photos, 12 megapixels each. */
	portrait: [number, number];
	wide: [number, number];
	limits?: UiMessage[];
	faq: ExactSize['faq'];
}

function photo({ kb, passport, page, portrait, wide, ...copy }: Photo): [string, ExactSize] {
	const size = `${kb} KB`;
	return [
		`compress-image-to-${kb}kb`,
		{
			tool: 'image.compress',
			params: { mode: 'target', targetKB: kb },
			name: phrase('Compress image to {size}', { size }),
			lead: phrase(
				'The limit is already set to {size}. Add a photo, compare before and after, then save it.',
				{ size }
			),
			fits: phrase('What {size} is enough for', { size }),
			rows: [
				[uiLabel('Passport-size photo, 413 × 531 pixels'), passport],
				[uiLabel('Portrait from a phone, 3000 × 4000 pixels'), pixels(portrait)],
				[uiLabel('Wide photo from a phone, 4000 × 3000 pixels'), pixels(wide)],
				[uiLabel('Photo of an A4 page'), page]
			],
			note: 'Measured with this tool on real photos. Yours can differ: fine detail needs more KB.',
			steps: [
				phrase('Add a JPG, PNG, WebP or HEIC photo. The maximum size is already {size}.', { size }),
				'Choose the format your form accepts, then select “Compress image”. Check the size, format and fine detail.',
				'Does your form ask for exact pixels? Use “Resize & crop” first, then turn on “Keep the width and height” here. Otherwise a large photo gets fewer pixels to fit a small limit.'
			],
			...copy
		}
	];
}

interface Scan {
	kb: number;
	searchTitle: string;
	answer: UiMessage;
	/** Scanned pages, the KB they take, and whether small print can be read. */
	pages: [count: number, kb: number, result: UiMessage][];
	limits?: UiMessage[];
	faq: ExactSize['faq'];
}

const CLEAR = uiLabel('Readable');
const BLURRED = uiLabel('Hard to read');
const TOO_LARGE = uiLabel('Over the limit');

function scan({ kb, pages, faq, ...copy }: Scan): [string, ExactSize] {
	const size = `${kb} KB`;
	return [
		`compress-pdf-to-${kb}kb`,
		{
			tool: 'pdf.compress',
			params: { mode: 'target-kb', targetKB: kb },
			name: phrase('Compress PDF to {size}', { size }),
			lead: phrase(
				'The limit is already set to {size}. Add a PDF, check the result, then save it.',
				{ size }
			),
			fits: phrase('How many scanned pages fit in {size}', { size }),
			head: [uiLabel('Pages'), uiLabel('Size'), uiLabel('Result')],
			rows: pages.map(([count, taken, result]) => [String(count), `${taken}\u00a0KB`, result]),
			note: 'Measured with this tool on A4 pages scanned in colour at 200 DPI, about 580 KB each. “Readable” means normal text: small print needs fewer pages or a larger size. Pages with photos need more.',
			steps: [
				'Choose a PDF. If it’s digitally signed, keep the original, too: in a smaller copy, the signature can’t be verified any more.',
				phrase(
					'The maximum size is already {size}. If your form allows more, choose a larger size: the pages look better.',
					{ size }
				),
				'Select “Compress PDF”. Check the final size and zoom in on small print before submitting the copy.'
			],
			faq: [
				...faq,
				{
					q: 'My scan has more pages. What can I do?',
					a: 'Keep only the pages the form asks for with “Organize pages”, or make several files with “Split PDF”. A new scan in black and white or at a lower resolution is smaller from the start.'
				},
				{
					q: 'Will text stay selectable?',
					a: 'Existing text stays selectable. A picture of text is still a picture; use OCR PDF to make a scan searchable.'
				}
			],
			...copy
		}
	];
}

export const exactSizes = new Map<string, ExactSize>([
	photo({
		kb: 20,
		searchTitle: 'Resize image to 20 KB — photo or signature, no upload',
		answer: uiLabel(
			'Make a photo 20 KB or smaller for an online form. A passport-size photo keeps all its pixels. Crop a phone photo to the face first, or it gets very small.'
		),
		passport: uiLabel('Keeps all its pixels and looks almost the same'),
		portrait: [400, 530],
		wide: [450, 340],
		page: uiLabel('Small print is too blurred to read'),
		faq: [
			{
				q: 'Why does my photo get so small at 20 KB?',
				a: 'A phone photo has about 12 million pixels, far too many for 20 KB. Crop it to the face with “Resize & crop” first. At passport size, 413 × 531 pixels, it keeps its detail.'
			},
			{
				q: 'Is 20 KB enough for a signature?',
				a: 'Yes. “Signature extractor” cuts it out of a photo of the paper and can save it between 10 and 20 KB.'
			}
		]
	}),
	photo({
		kb: 50,
		searchTitle: 'Compress image to 50 KB — JPG, PNG or HEIC photo',
		answer: uiLabel(
			'Make a photo 50 KB or smaller for an online form. A passport-size photo looks the same as before, and a photographed certificate stays readable.'
		),
		passport: uiLabel('Keeps all its pixels and looks the same'),
		portrait: [740, 990],
		wide: [760, 570],
		page: uiLabel('Small print stays readable'),
		faq: [
			{
				q: 'My form asks for 20 to 50 KB. What do I enter?',
				a: 'Choose 50 KB, then enter 20 as the minimum size. You get the best quality that fits between them.'
			},
			{
				q: 'Can I send a photo of a marksheet at 50 KB?',
				a: 'Usually. In our test, the small print on a photographed A4 page was readable at 50 KB, but not at 20 KB. Zoom in and check before you send it.'
			}
		]
	}),
	photo({
		kb: 100,
		searchTitle: 'Compress image to 100 KB — JPG, PNG or HEIC photo',
		answer: uiLabel(
			'Make a photo 100 KB or smaller for an online form. The small print on a photographed certificate stays sharp, and a portrait still fills a phone screen.'
		),
		passport: uiLabel('Full quality at 65 to 80 KB'),
		portrait: [1170, 1560],
		wide: [1120, 840],
		page: uiLabel('Small print is sharp'),
		limits: [BYTES],
		faq: [
			{
				q: 'My photo stays far below 100 KB. Is that a problem?',
				a: 'No, 100 KB is only the maximum. A passport-size photo usually takes 65 to 80 KB at full quality. If your form also has a minimum, enter it as the minimum size.'
			}
		]
	}),
	photo({
		kb: 200,
		searchTitle: 'Compress image to 200 KB — JPG, PNG or HEIC photo',
		answer: uiLabel(
			'Make a photo 200 KB or smaller for an online form. A photographed A4 page keeps enough detail to print it again, at about 260 DPI.'
		),
		passport: uiLabel('Full quality at 65 to 80 KB'),
		portrait: [1800, 2400],
		wide: [1730, 1300],
		page: uiLabel('Sharp enough to print again'),
		faq: [
			{
				q: 'Should I choose 200 KB or 100 KB?',
				a: 'If the form allows 200 KB, use it for photographed documents: the page keeps more than twice as many pixels. For a passport-size photo it makes no difference.'
			}
		]
	}),
	scan({
		kb: 100,
		searchTitle: 'Compress PDF to 100 KB online — free, no upload',
		answer: uiLabel(
			'Make a PDF 100 KB or smaller for an online form. Up to three scanned pages stay readable at this size, and a PDF of typed text often fits as it is.'
		),
		pages: [
			[1, 89, CLEAR],
			[3, 95, CLEAR],
			[5, 89, BLURRED],
			[6, 107, TOO_LARGE]
		],
		limits: [BYTES],
		faq: [
			{
				q: 'Why is my PDF still larger than 100 KB?',
				a: 'It probably has too many scanned pages. In our test, five pages fit but were hard to read, and six no longer fit.'
			}
		]
	}),
	scan({
		kb: 200,
		searchTitle: 'Compress PDF to 200 KB online — free, no upload',
		answer: uiLabel(
			'Make a PDF 200 KB or smaller for an online form. Up to five scanned pages stay readable, and a single certificate keeps almost all its detail.'
		),
		pages: [
			[1, 166, CLEAR],
			[3, 191, CLEAR],
			[5, 175, CLEAR],
			[8, 183, BLURRED],
			[12, 219, TOO_LARGE]
		],
		faq: [
			{
				q: 'Is 200 KB enough for a marksheet?',
				a: 'Yes. One scanned A4 page takes about 170 KB at almost full resolution, so marks, stamps and signatures stay sharp.'
			}
		]
	}),
	scan({
		kb: 300,
		searchTitle: 'Compress PDF to 300 KB online — free, no upload',
		answer: uiLabel(
			'Make a PDF 300 KB or smaller for an online form. Up to eight scanned pages stay readable, and a one-page scan keeps its full resolution.'
		),
		pages: [
			[1, 209, CLEAR],
			[5, 282, CLEAR],
			[8, 288, CLEAR],
			[10, 275, BLURRED],
			[14, 288, BLURRED]
		],
		faq: [
			{
				q: 'Is it worth using the full 300 KB?',
				a: 'For one page, no: our test page took only 210 KB at full resolution. From three pages on, yes. They look clearer than at 200 KB.'
			}
		]
	}),
	scan({
		kb: 500,
		searchTitle: 'Compress PDF to 500 KB online — free, no upload',
		answer: uiLabel(
			'Make a PDF 500 KB or smaller for an online form. Up to twelve scanned pages stay readable, such as an application with all its certificates.'
		),
		pages: [
			[1, 209, CLEAR],
			[5, 476, CLEAR],
			[10, 463, CLEAR],
			[12, 436, CLEAR],
			[16, 448, BLURRED],
			[20, 463, BLURRED]
		],
		faq: [
			{
				q: 'When do I need 500 KB?',
				a: 'For five or more scanned pages. One to three pages look nearly as good at 300 KB.'
			}
		]
	})
]);

/** A tool's pages for one size, without the page they're listed on. */
export const sizePages = (tool: string, page: string) =>
	[...exactSizes]
		.filter(([slug, size]) => size.tool === tool && slug !== page)
		.map(([slug, { name }]) => ({ slug, name }));
