/** Render an InvoiceDoc to a tidy A4 PDF with pdf-lib (works in browsers, workers and Node). */
import { LineCapStyle, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import QRCode from 'qrcode';
import { amountInWords, computeTotals, currency, docTexts, docTitle, money, stateName, type InvoiceDoc, type Party } from './invoice';
import { upiLink, validUpi } from './upi';
import { pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';

const PAGE: [number, number] = [595.28, 841.89];
const M = 40;
const W = PAGE[0] - 2 * M;
const FOOTER = 36;

/**
 * The Rupee sign isn't in the standard PDF fonts, so it's drawn as vector strokes
 * (1000-unit em, SVG y-down, origin on the baseline) with the advance of a digit.
 */
const RUPEE = '₹';
const RUPEE_PATH = 'M 40 -700 L 520 -700 M 40 -555 L 520 -555 M 215 -700 C 372 -700 432 -640 432 -555 C 432 -470 365 -420 215 -420 L 88 -420 L 420 0';
const RUPEE_ADVANCE = 0.556;

const hex = (h: string): RGB => {
	const n = parseInt(h.replace('#', ''), 16) || 0;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const tint = (c: RGB, k: number): RGB => rgb(c.red + (1 - c.red) * k, c.green + (1 - c.green) * k, c.blue + (1 - c.blue) * k);

const INK = hex('#111827');
const MUTED = hex('#5b6472');
const LINE = hex('#e3e6ea');

interface Style {
	size: number;
	font: PDFFont;
	color?: RGB;
	bold?: boolean;
}

class Writer {
	pages: PDFPage[] = [];
	page!: PDFPage;
	y = 0;
	constructor(
		readonly pdf: PDFDocument,
		readonly regular: PDFFont,
		readonly bold: PDFFont,
		readonly accent: RGB,
		private onNewPage: (w: Writer) => void,
		/** Text beyond the standard fonts (India's scripts): shaped and set in Tiffin's fonts, ₹ included. */
		private readonly shaped?: PdfTextFonts
	) {}

	addPage() {
		this.page = this.pdf.addPage(PAGE);
		this.pages.push(this.page);
		this.y = PAGE[1] - M;
		this.onNewPage(this);
	}

	/** Start a new page unless `height` points still fit above the footer. */
	ensure(height: number) {
		if (this.y - height < M + FOOTER) this.addPage();
	}

	width(text: string, s: Style): number {
		if (this.shaped) return this.shaped.measure(text, s.size, { bold: s.font === this.bold });
		const parts = text.split(RUPEE);
		return parts.reduce((n, p) => n + (p ? s.font.widthOfTextAtSize(p, s.size) : 0), 0) + (parts.length - 1) * RUPEE_ADVANCE * s.size;
	}

	text(text: string, x: number, y: number, s: Style, align: 'left' | 'right' | 'center' = 'left') {
		const color = s.color ?? INK;
		let cx = align === 'left' ? x : align === 'right' ? x - this.width(text, s) : x - this.width(text, s) / 2;
		if (this.shaped) {
			this.shaped.draw(this.page, text, { x: cx, y, size: s.size, bold: s.font === this.bold, color });
			return;
		}
		text.split(RUPEE).forEach((part, i) => {
			if (i > 0) {
				this.page.drawSvgPath(RUPEE_PATH, { x: cx, y, scale: s.size / 1000, borderColor: color, borderWidth: s.font === this.bold ? 104 : 76, borderLineCap: LineCapStyle.Butt });
				cx += RUPEE_ADVANCE * s.size;
			}
			if (part) {
				// pdf-text: latin-only — invoicePdf() sends text the standard fonts lack through pdf-text.
				this.page.drawText(part, { x: cx, y, size: s.size, font: s.font, color });
				cx += s.font.widthOfTextAtSize(part, s.size);
			}
		});
	}

	wrap(text: string, s: Style, width: number): string[] {
		const out: string[] = [];
		for (const para of text.replace(/\r/g, '').replace(/\t/g, ' ').split('\n')) {
			let line = '';
			for (const word of para.split(/ +/)) {
				const next = line ? `${line} ${word}` : word;
				if (this.width(next, s) <= width) {
					line = next;
					continue;
				}
				if (line) out.push(line);
				// Break words that are wider than the column on their own.
				let rest = word;
				while (this.width(rest, s) > width && rest.length > 1) {
					let cut = rest.length - 1;
					while (cut > 1 && this.width(rest.slice(0, cut), s) > width) cut--;
					out.push(rest.slice(0, cut));
					rest = rest.slice(cut);
				}
				line = rest;
			}
			out.push(line);
		}
		return out;
	}

	/** Draw wrapped lines downward from the current y; returns the height used. */
	para(text: string, x: number, width: number, s: Style, lead = 1.35): number {
		const lines = this.wrap(text, s, width);
		for (const l of lines) {
			this.ensure(s.size * lead);
			this.y -= s.size * lead;
			this.text(l, x, this.y + s.size * 0.3, s);
		}
		return lines.length * s.size * lead;
	}

	rule(x1: number, x2: number, y: number, color = LINE, thickness = 0.75) {
		this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
	}
}

function dataUrlBytes(url: string): { bytes: Uint8Array; png: boolean } | null {
	const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(url);
	if (!m) return null;
	const bin = atob(m[2]!);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return { bytes, png: m[1] === 'png' };
}

async function embed(pdf: PDFDocument, url: string): Promise<PDFImage | null> {
	const d = url ? dataUrlBytes(url) : null;
	if (!d) return null;
	try {
		return d.png ? await pdf.embedPng(d.bytes) : await pdf.embedJpg(d.bytes);
	} catch {
		return null;
	}
}

function fit(img: PDFImage, maxW: number, maxH: number) {
	const s = Math.min(maxW / img.width, maxH / img.height, 1);
	return { width: img.width * s, height: img.height * s };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDate(iso: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}` : iso;
}

/** Characters the standard PDF font can't print (₹ is drawn separately). */
export function unsupportedChars(doc: InvoiceDoc, supported: Set<number>): string[] {
	const bad = new Set<string>();
	for (const t of docTexts(doc)) for (const ch of t) if (!/[\n\r\t₹]/.test(ch) && !supported.has(ch.codePointAt(0)!)) bad.add(ch);
	return [...bad];
}

/**
 * The invoice as a PDF. Latin text prints in the standard fonts; with `assets` (where Tiffin's fonts load
 * from), names, addresses and items in India's scripts print too, shaped and set in Tiffin's fonts.
 */
export async function invoicePdf(doc: InvoiceDoc, assets?: AssetContext): Promise<Uint8Array> {
	const pdf = await PDFDocument.create();
	const regular = await pdf.embedFont(StandardFonts.Helvetica);
	const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
	const bad = unsupportedChars(doc, new Set(regular.getCharacterSet()));
	let shaped: PdfTextFonts | undefined;
	if (bad.length && assets) {
		const texts = docTexts(doc);
		shaped = await pdfTextFonts(pdf, assets, texts, { mode: 'shaped', bold: true });
		const missing = shaped.unsupported(texts);
		if (missing.length)
			throw new ToolError(
				phrase('Tiffin’s fonts can’t print “{value}”.', { value: missing.slice(0, 8).join(' ') }),
				'Invoices can use Latin letters, India’s scripts and common symbols such as ₹.'
			);
	} else if (bad.length) {
		throw new ToolError(
			phrase("The PDF font can't print “{value}”.", { value: bad.slice(0, 8).join(' ') }),
			'Invoices support Latin letters (including accents like é and ü) and the ₹ sign. Please write names and addresses in English script.'
		);
	}
	const title = docTitle(doc);
	pdf.setTitle(`${title} ${doc.number}`.trim());
	pdf.setSubject(doc.seller.name ? `${title} from ${doc.seller.name}` : title);
	pdf.setCreator('Tiffin');
	pdf.setProducer('Tiffin (pdf-lib)');

	const cur = currency(doc.currency);
	const grouping = doc.words === 'international' ? 'international' : 'indian';
	const $ = (minor: number) => money(minor, cur, cur.code === 'INR' ? grouping : 'international');
	const t = computeTotals(doc);
	const accent = hex(doc.accent || '#1d4ed8');
	const S = {
		small: { size: 8, font: regular, color: MUTED },
		body: { size: 9, font: regular },
		bodyMuted: { size: 9, font: regular, color: MUTED },
		bodyBold: { size: 9, font: bold },
		label: { size: 7.5, font: bold, color: MUTED },
		th: { size: 8, font: bold },
		name: { size: 13, font: bold },
		title: { size: 20, font: bold, color: accent },
		total: { size: 11, font: bold }
	} satisfies Record<string, Style>;

	const [logo, signature] = await Promise.all([embed(pdf, doc.logo), embed(pdf, doc.signature)]);

	// Table layout depends on which columns are needed.
	const anyHsn = doc.gst && doc.items.some((i) => i.hsn.trim());
	const anyDisc = doc.items.some((i) => i.discount > 0);
	const anyTax = doc.items.some((i) => i.tax > 0);
	type Col = { key: string; label: string; width: number; align: 'left' | 'right' };
	const cols: Col[] = [
		{ key: 'n', label: '#', width: 18, align: 'left' },
		{ key: 'item', label: 'Item & description', width: 0, align: 'left' },
		...(anyHsn ? [{ key: 'hsn', label: 'HSN/SAC', width: 50, align: 'left' as const }] : []),
		{ key: 'qty', label: 'Qty', width: 46, align: 'right' },
		{ key: 'rate', label: 'Rate', width: 64, align: 'right' },
		...(anyDisc ? [{ key: 'disc', label: 'Disc.', width: 34, align: 'right' as const }] : []),
		...(anyTax ? [{ key: 'taxable', label: 'Taxable', width: 70, align: 'right' as const }, { key: 'tax', label: doc.gst ? 'GST' : doc.taxLabel.trim() || 'Tax', width: 34, align: 'right' as const }] : []),
		{ key: 'amount', label: 'Amount', width: 74, align: 'right' }
	];
	const fixed = cols.reduce((n, c) => n + c.width, 0);
	cols[1]!.width = W - fixed;
	const colX: number[] = [];
	cols.reduce((x, c) => (colX.push(x), x + c.width), M);
	const pad = 5;

	const tableHeader = (w: Writer) => {
		const h = 18;
		w.page.drawRectangle({ x: M, y: w.y - h, width: W, height: h, color: tint(accent, 0.9) });
		cols.forEach((c, i) => {
			const x = c.align === 'right' ? colX[i]! + c.width - pad : colX[i]! + pad;
			w.text(c.label, x, w.y - 12, S.th, c.align);
		});
		w.y -= h;
	};

	let inTable = false;
	const w = new Writer(pdf, regular, bold, accent, (wr) => {
		wr.page.drawRectangle({ x: 0, y: PAGE[1] - 4, width: PAGE[0], height: 4, color: accent });
		if (wr.pages.length > 1) {
			wr.text(`${title} ${doc.number} · continued`, M, wr.y - 8, S.small);
			wr.y -= 20;
			if (inTable) tableHeader(wr);
		}
	}, shaped);
	w.addPage();

	// ── Header ──
	const top = w.y;
	let left = top;
	if (logo) {
		const d = fit(logo, 160, 56);
		w.page.drawImage(logo, { x: M, y: top - d.height, ...d });
		left -= d.height + 10;
	}
	const sellerLines = (p: Party, width: number, startY: number) => {
		let y = startY;
		const line = (txt: string, st: Style) => {
			for (const l of w.wrap(txt, st, width)) {
				y -= st.size * 1.35;
				w.text(l, M, y + st.size * 0.3, st);
			}
		};
		if (p.name) line(p.name, S.name);
		if (p.address) line(p.address, S.bodyMuted);
		if (doc.gst && p.gstin) line(`GSTIN: ${p.gstin.toUpperCase()}${p.state ? `  ·  State: ${stateName(p.state)} (${p.state})` : ''}`, S.body);
		const contact = [p.phone, p.email].filter(Boolean).join('  ·  ');
		if (contact) line(contact, S.bodyMuted);
		return y;
	};
	left = sellerLines(doc.seller, W * 0.55, left);

	let right = top;
	const rx = M + W;
	right -= 18;
	w.text(title.toUpperCase(), rx, right, S.title, 'right');
	right -= 8;
	const meta: [string, string][] = [
		[doc.kind === 'quotation' ? 'Quotation no.' : doc.kind === 'receipt' ? 'Receipt no.' : 'Invoice no.', doc.number],
		['Date', prettyDate(doc.date)],
		...(doc.dueDate && doc.kind !== 'receipt' ? [[doc.kind === 'quotation' ? 'Valid until' : 'Due date', prettyDate(doc.dueDate)] as [string, string]] : []),
		...(doc.gst && (doc.placeOfSupply || doc.buyer.state) ? [['Place of supply', `${stateName(doc.placeOfSupply || doc.buyer.state)} (${doc.placeOfSupply || doc.buyer.state})`] as [string, string]] : []),
		...(doc.gst && doc.reverseCharge ? [['Reverse charge', 'Yes'] as [string, string]] : [])
	];
	const labelX = rx - 230;
	for (const [k, v] of meta) {
		if (!v) continue;
		right -= 13;
		w.text(k, labelX, right, S.bodyMuted);
		w.wrap(v, S.bodyBold, 148).forEach((l, i) => {
			if (i) right -= 11.5;
			w.text(l, rx, right, S.bodyBold, 'right');
		});
	}
	w.y = Math.min(left, right) - 22;

	// ── Parties ──
	const colW = (W - 20) / 2;
	const partyBlock = (label: string, p: Party | null, extra: string, x: number) => {
		let y = w.y;
		w.text(label, x, y, S.label);
		y -= 4;
		const line = (txt: string, st: Style) => {
			for (const l of w.wrap(txt, st, colW)) {
				y -= st.size * 1.35;
				w.text(l, x, y + st.size * 0.3, st);
			}
		};
		if (p) {
			if (p.name) line(p.name, { size: 11, font: bold });
			if (p.address) line(p.address, S.bodyMuted);
			if (doc.gst && p.gstin) line(`GSTIN: ${p.gstin.toUpperCase()}`, S.body);
			if (doc.gst && p.state) line(`State: ${stateName(p.state)} (${p.state})`, S.bodyMuted);
			const contact = [p.phone, p.email].filter(Boolean).join('  ·  ');
			if (contact) line(contact, S.bodyMuted);
		} else line(extra, S.bodyMuted);
		return y;
	};
	const buyerLabel = doc.kind === 'receipt' ? 'RECEIVED FROM' : doc.kind === 'quotation' ? 'QUOTATION FOR' : 'BILL TO';
	const bottoms = [partyBlock(buyerLabel, doc.buyer, '', M)];
	if (doc.shipTo.trim()) bottoms.push(partyBlock('SHIP TO', null, doc.shipTo, M + colW + 20));
	w.y = Math.min(...bottoms) - 18;

	// ── Items ──
	w.ensure(60);
	inTable = true;
	tableHeader(w);
	const unitOf = (u: string) => (u.trim() ? ` ${u.trim()}` : '');
	const qtyText = (q: number) => (Number.isInteger(q) ? String(q) : String(Math.round(q * 1000) / 1000));
	doc.items.forEach((it, i) => {
		const lt = t.lines[i]!;
		const itemCol = cols.findIndex((c) => c.key === 'item');
		const desc = w.wrap(it.description || '—', S.body, cols[itemCol]!.width - 2 * pad);
		const h = Math.max(18, desc.length * 11.5 + 7);
		if (w.y - h < M + FOOTER) w.addPage();
		const base = w.y - 12;
		const cell = (key: string, value: string) => {
			const ci = cols.findIndex((c) => c.key === key);
			if (ci < 0) return;
			const c = cols[ci]!;
			w.text(value, c.align === 'right' ? colX[ci]! + c.width - pad : colX[ci]! + pad, base, S.body, c.align);
		};
		cell('n', String(i + 1));
		desc.forEach((l, k) => w.text(l, colX[itemCol]! + pad, base - k * 11.5, S.body));
		cell('hsn', it.hsn);
		cell('qty', `${qtyText(it.qty)}${unitOf(it.unit)}`);
		cell('rate', $(Math.round(it.rate * 10 ** cur.decimals)));
		cell('disc', it.discount ? `${it.discount}%` : '');
		cell('taxable', $(lt.taxable));
		cell('tax', `${it.tax}%`);
		cell('amount', $(lt.total));
		w.y -= h;
		w.rule(M, M + W, w.y);
	});
	inTable = false;
	w.y -= 14;

	// ── Totals (right) and words + GST summary (left) ──
	const rows: [string, string, Style?][] = [['Subtotal', $(t.subtotal)]];
	if (t.discount) rows.push(['Discount', `-${$(t.discount)}`]);
	if (t.discount && t.taxes.length) rows.push(['Taxable amount', $(t.taxable)]);
	for (const tx of t.taxes) rows.push([tx.label, $(tx.amount)]);
	if (t.charges) rows.push([doc.chargesLabel.trim() || 'Other charges', $(t.charges)]);
	if (t.roundOff) rows.push(['Round off', t.roundOff > 0 ? `+${$(t.roundOff)}` : $(t.roundOff)]);
	const totalsW = 230;
	const tx0 = M + W - totalsW;
	const summaryRows = doc.gst ? t.summary.filter((s) => s.rate > 0).length : 0;
	// Reserve room for both columns so they stay on one page.
	w.ensure(Math.max(rows.length * 15 + 80, 60 + (summaryRows ? summaryRows * 12 + 30 : 0)));
	const startY = w.y;
	let ty = startY;
	for (const [k, v] of rows) {
		ty -= 15;
		w.text(k, tx0 + 6, ty, S.bodyMuted);
		w.text(v, M + W - 6, ty, S.body, 'right');
	}
	ty -= 10;
	w.page.drawRectangle({ x: tx0, y: ty - 22, width: totalsW, height: 26, color: tint(accent, 0.9) });
	w.text('Total', tx0 + 6, ty - 13, S.total);
	w.text($(t.total), M + W - 6, ty - 13, S.total, 'right');
	ty -= 26;
	if (doc.kind === 'receipt') {
		ty -= 15;
		w.text('Amount received', tx0 + 6, ty, S.bodyBold);
		w.text($(t.paid), M + W - 6, ty, S.bodyBold, 'right');
		if (t.balance > 0) {
			ty -= 15;
			w.text('Balance', tx0 + 6, ty, S.bodyMuted);
			w.text($(t.balance), M + W - 6, ty, S.body, 'right');
		}
	} else if (t.paid > 0) {
		ty -= 15;
		w.text('Paid', tx0 + 6, ty, S.bodyMuted);
		w.text(`-${$(t.paid)}`, M + W - 6, ty, S.body, 'right');
		ty -= 15;
		w.text('Balance due', tx0 + 6, ty, S.bodyBold);
		w.text($(t.balance), M + W - 6, ty, S.bodyBold, 'right');
	}

	// Left column beside the totals.
	const lw = W - totalsW - 24;
	w.y = startY;
	w.y -= 4;
	w.text('AMOUNT IN WORDS', M, w.y - 8, S.label);
	w.y -= 10;
	w.para(amountInWords(doc.kind === 'receipt' ? t.paid : t.total, cur, grouping), M, lw, S.bodyBold);
	if (doc.gst && t.taxes.length && t.summary.length) {
		w.y -= 12;
		const intra = t.split === 'intra';
		const sc = intra ? ['Tax rate', 'Taxable', 'CGST', 'SGST', 'Total tax'] : ['Tax rate', 'Taxable', 'IGST', 'Total tax'];
		const cw = lw / sc.length;
		w.page.drawRectangle({ x: M, y: w.y - 14, width: lw, height: 14, color: hex('#f3f4f6') });
		sc.forEach((h, i) => w.text(h, i ? M + cw * (i + 1) - 4 : M + 4, w.y - 10, { size: 7.5, font: bold }, i ? 'right' : 'left'));
		w.y -= 14;
		for (const r of t.summary.filter((s) => s.rate > 0)) {
			w.y -= 12;
			const vals = intra ? [`${r.rate}%`, $(r.taxable), $(r.cgst), $(r.sgst), $(r.cgst + r.sgst)] : [`${r.rate}%`, $(r.taxable), $(r.igst), $(r.igst)];
			vals.forEach((v, i) => w.text(v, i ? M + cw * (i + 1) - 4 : M + 4, w.y + 3, { size: 7.5, font: regular }, i ? 'right' : 'left'));
		}
	}
	w.y = Math.min(w.y, ty) - 22;

	// ── Payment ──
	const bankRows = (
		[
			['Account name', doc.bank.name],
			['Account no.', doc.bank.account],
			['IFSC', doc.bank.ifsc.toUpperCase()],
			['Bank', doc.bank.bank],
			['Bank branch', doc.bank.branch],
			['SWIFT', doc.bank.swift.toUpperCase()]
		] as [string, string][]
	).filter(([, v]) => v.trim());
	const upiOk = cur.code === 'INR' && doc.showUpiQr && validUpi(doc.upi) && doc.kind !== 'receipt';
	const payable = t.balance > 0 ? t.balance : t.total;
	if (bankRows.length || upiOk || (doc.kind === 'receipt' && (doc.paymentMethod || doc.paymentRef))) {
		const qr = 84;
		w.ensure(Math.max(bankRows.length * 13 + 24, upiOk ? qr + 40 : 0));
		const blockTop = w.y;
		let y = w.y;
		if (doc.kind === 'receipt') {
			w.text('PAYMENT', M, y, S.label);
			y -= 4;
			if (doc.paymentMethod) {
				y -= 13;
				w.text(`Paid by ${doc.paymentMethod}${doc.paymentRef ? `  ·  Ref. ${doc.paymentRef}` : ''}`, M, y, S.body);
			} else if (doc.paymentRef) {
				y -= 13;
				w.text(`Reference: ${doc.paymentRef}`, M, y, S.body);
			}
			y -= 10;
		}
		if (bankRows.length) {
			w.text('BANK DETAILS', M, y, S.label);
			y -= 4;
			for (const [k, v] of bankRows) {
				y -= 13;
				w.text(k, M, y, S.bodyMuted);
				w.text(v, M + 78, y, S.body);
			}
		}
		if (upiOk) {
			const link = upiLink({ vpa: doc.upi, name: doc.seller.name || doc.bank.name, amount: payable / 10 ** cur.decimals, note: `${docTitle(doc)} ${doc.number}` });
			const q = QRCode.create(link, { errorCorrectionLevel: 'M' });
			const n = q.modules.size;
			const cellSize = qr / (n + 2);
			const left0 = bankRows.length ? M + W * 0.5 : M;
			const qy = blockTop - qr;
			w.page.drawRectangle({ x: left0, y: qy, width: qr, height: qr, color: rgb(1, 1, 1) });
			for (let r = 0; r < n; r++) {
				let c = 0;
				while (c < n) {
					if (!q.modules.get(r, c)) {
						c++;
						continue;
					}
					let e = c;
					while (e < n && q.modules.get(r, e)) e++;
					w.page.drawRectangle({ x: left0 + (c + 1) * cellSize, y: qy + qr - (r + 2) * cellSize, width: (e - c) * cellSize, height: cellSize, color: INK });
					c = e;
				}
			}
			const tx = left0 + qr + 10;
			w.text('PAY WITH UPI', tx, blockTop - 10, S.label);
			w.text(`Scan to pay ${$(payable)}`, tx, blockTop - 25, S.bodyBold);
			w.text(doc.upi.trim(), tx, blockTop - 38, S.bodyMuted);
			w.text('Works with any UPI app', tx, blockTop - 51, S.small);
			y = Math.min(y, qy);
		}
		w.y = y - 18;
	}

	// ── Notes & terms ──
	for (const [label, body] of [
		['NOTES', doc.notes],
		['TERMS & CONDITIONS', doc.terms]
	] as const) {
		if (!body.trim()) continue;
		w.ensure(30);
		w.text(label, M, w.y, S.label);
		w.y -= 2;
		w.para(body.trim(), M, W * 0.62, S.bodyMuted);
		w.y -= 12;
	}

	// ── Signature ──
	if (signature || doc.signatory.trim() || doc.seller.name.trim()) {
		w.ensure(90);
		const sx = M + W - 180;
		let y = w.y - 6;
		if (signature) {
			const d = fit(signature, 170, 50);
			w.page.drawImage(signature, { x: sx + (180 - d.width) / 2, y: y - d.height, ...d });
			y -= d.height + 4;
		} else y -= 40;
		w.rule(sx, sx + 180, y, MUTED, 0.6);
		w.text(doc.signatory.trim() || 'Authorised signatory', sx + 90, y - 11, S.bodyBold, 'center');
		if (doc.seller.name.trim()) w.text(`For ${doc.seller.name.trim()}`, sx + 90, y - 23, S.small, 'center');
		w.y = y - 30;
	}

	// ── Footers ──
	const total = w.pages.length;
	w.pages.forEach((p, i) => {
		w.page = p;
		w.rule(M, M + W, M + 18, LINE, 0.5);
		w.text(`${title} ${doc.number}`.trim(), M, M + 6, S.small);
		if (doc.kind === 'invoice' && doc.gst) w.text('This is a computer-generated document.', M + W / 2, M + 6, S.small, 'center');
		w.text(`Page ${i + 1} of ${total}`, M + W, M + 6, S.small, 'right');
	});

	return pdf.save({ useObjectStreams: true });
}
