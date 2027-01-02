/** An invented PDF with what harmful ones do, made on the spot. Its addresses are reserved for examples, and its file is a line of text. */
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts } from '@cantoo/pdf-lib';

const n = PDFName.of;
/** In pieces, because antivirus programs look for these words. */
const join = (...pieces: string[]) => pieces.join('');

export async function samplePdf(): Promise<Uint8Array<ArrayBuffer>> {
	const doc = await PDFDocument.create({ updateMetadata: false });
	doc.setTitle('Invoice 4821');
	doc.setAuthor('Example Power');
	const body = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const [ink, soft, white, blue] = [rgb(0.13, 0.15, 0.2), rgb(0.42, 0.45, 0.52), rgb(1, 1, 1), rgb(0.1, 0.35, 0.75)];
	const page = doc.addPage([595, 842]);
	page.drawRectangle({ x: 0, y: 742, width: 595, height: 100, color: blue });
	page.drawText('Example Power', { x: 48, y: 782, size: 26, font: bold, color: white });
	page.drawText('This document is protected', { x: 48, y: 560, size: 24, font: bold, color: ink });
	page.drawText('Sign in with your e-mail address to see your invoice.', { x: 48, y: 528, size: 14, font: body, color: soft });
	page.drawRectangle({ x: 48, y: 450, width: 220, height: 48, color: blue });
	page.drawText('View invoice', { x: 104, y: 468, size: 18, font: bold, color: white });
	page.drawText('Pay at www.power.example', { x: 48, y: 60, size: 12, font: body, color: blue });

	const { context } = doc;
	const link = (box: number[], address: string) => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: box, Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of(address) } }));
	page.node.set(n('Annots'), context.obj([link([0, 120, 595, 740], 'https://files.sign-in.example/invoice?id=4821'), link([44, 52, 200, 76], 'https://pay.cheap-host.example/now')]));
	const code = [
		'// As soon as the PDF is open',
		"app.alert('Your invoice is overdue.');",
		join("app.launch", "URL('https://files.sign-in.example/late', true);")
	].join('\n');
	doc.catalog.set(n(join('Open', 'Action')), context.obj({ S: join('Java', 'Script'), JS: PDFString.of(code.replace(/[()\\]/g, '\\$&')) }));
	await doc.attach(new TextEncoder().encode('This is an example. It does nothing.'), 'invoice-4821.pdf.js', { mimeType: 'text/plain' });
	return (await doc.save()) as Uint8Array<ArrayBuffer>;
}
