import QRCode from 'qrcode';

export type Ecc = 'L' | 'M' | 'Q' | 'H';

export interface QrOptions {
	ecc: Ecc;
	margin: number;
	dark: string;
	light: string;
	width: number;
}

export async function qrSvg(text: string, o: QrOptions): Promise<string> {
	return QRCode.toString(text, { type: 'svg', errorCorrectionLevel: o.ecc, margin: o.margin, color: { dark: o.dark, light: o.light }, width: o.width });
}

/** Draw into a canvas and return a PNG blob (no data: URLs needed). */
export async function qrPng(text: string, o: QrOptions): Promise<Blob> {
	const canvas = document.createElement('canvas');
	await QRCode.toCanvas(canvas, text, { errorCorrectionLevel: o.ecc, margin: o.margin, color: { dark: o.dark, light: o.light }, width: o.width });
	return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
}

export async function qrToCanvas(canvas: HTMLCanvasElement, text: string, o: QrOptions): Promise<void> {
	await QRCode.toCanvas(canvas, text, { errorCorrectionLevel: o.ecc, margin: o.margin, color: { dark: o.dark, light: o.light }, width: o.width });
}

/** Escape per the Wi-Fi QR convention (\ ; , : ") */
const wifiEscape = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

export function wifiPayload(ssid: string, password: string, security: 'WPA' | 'WEP' | 'nopass', hidden: boolean): string {
	return `WIFI:T:${security};S:${wifiEscape(ssid)};${security === 'nopass' ? '' : `P:${wifiEscape(password)};`}${hidden ? 'H:true;' : ''};`;
}

export function vcardPayload(c: { name: string; phone: string; email: string; org: string; url: string }): string {
	const esc = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
	return [
		'BEGIN:VCARD',
		'VERSION:3.0',
		`FN:${esc(c.name)}`,
		c.org && `ORG:${esc(c.org)}`,
		c.phone && `TEL:${esc(c.phone)}`,
		c.email && `EMAIL:${esc(c.email)}`,
		c.url && `URL:${esc(c.url)}`,
		'END:VCARD'
	]
		.filter(Boolean)
		.join('\n');
}

/** Decode QR/barcodes from an image using the native BarcodeDetector or a self-hosted zxing WASM. */
export async function scanImage(source: ImageBitmapSource, assetUrl: (p: string) => string): Promise<{ format: string; value: string }[]> {
	const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
	prepareZXingModule({
		overrides: {
			locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? assetUrl(`/vendor/zxing/${path}`) : prefix + path)
		}
	});
	const detector = new BarcodeDetector();
	const found = await detector.detect(source);
	return found.map((b) => ({ format: b.format, value: b.rawValue }));
}
