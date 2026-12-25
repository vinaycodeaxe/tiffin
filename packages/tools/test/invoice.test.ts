import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from '@cantoo/pdf-lib';
import {
	amountInWords,
	blankDoc,
	computeTotals,
	currency,
	financialYear,
	formatDocNumber,
	gstinCheckChar,
	gstRateNote,
	indianWords,
	internationalWords,
	money,
	nextSequence,
	normalizeDoc,
	validateGstin,
	type InvoiceDoc
} from '../src/lib/invoice';
import { invoicePdf, prettyDate } from '../src/lib/invoice-pdf';
import { readUpi, upiAmount, upiLink, upiProblem, validUpi } from '../src/lib/upi';
import { ctx, pdfBoxes, pdfLines, pdfPlaces } from './helpers';

/** Text drawn with pdf-lib (`<hex> Tj` inside Flate streams), enough to check what a PDF says. */
function pdfText(pdf: Uint8Array): string {
	const buf = Buffer.from(pdf);
	const out: string[] = [];
	let i = 0;
	while ((i = buf.indexOf('stream', i)) !== -1) {
		let start = i + 6;
		if (buf[start] === 0x0d) start++;
		if (buf[start] === 0x0a) start++;
		const end = buf.indexOf('endstream', start);
		if (end < 0) break;
		let stop = end;
		while (stop > start && (buf[stop - 1] === 0x0a || buf[stop - 1] === 0x0d)) stop--;
		try {
			const text = inflateSync(buf.subarray(start, stop)).toString('latin1');
			for (const m of text.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(Buffer.from(m[1]!, 'hex').toString('latin1'));
		} catch {
			/* not a flate stream */
		}
		i = end + 9;
	}
	return out.join('\n');
}

function sampleDoc(over: Partial<InvoiceDoc> = {}): InvoiceDoc {
	const d = blankDoc('invoice', new Date(2025, 10, 3));
	return {
		...d,
		number: 'INV-2025-26-007',
		seller: { name: 'Chai Point Traders', address: '12 MG Road\nPune 411001', gstin: '27AAPFU0939F1ZV', state: '27', email: 'hello@chai.example', phone: '+91 98200 00000' },
		buyer: { name: 'Priya Kulkarni', address: 'FC Road, Pune', gstin: '', state: '27', email: '', phone: '' },
		items: [
			{ description: 'Masala chai (1 kg)', hsn: '0902', qty: 2, unit: 'kg', rate: 100, discount: 10, tax: 18 },
			{ description: 'Steel tiffin box', hsn: '7323', qty: 1, unit: 'pcs', rate: 50, discount: 0, tax: 5 }
		],
		upi: 'chaipoint@okhdfcbank',
		...over
	};
}

describe('numbers in words', () => {
	it('speaks Indian and international numbering', () => {
		expect(indianWords(0)).toBe('Zero');
		expect(indianWords(1234567)).toBe('Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven');
		expect(indianWords(100000000)).toBe('Ten Crore');
		expect(indianWords(1234567890)).toBe('One Hundred Twenty-Three Crore Forty-Five Lakh Sixty-Seven Thousand Eight Hundred Ninety');
		expect(internationalWords(1234567)).toBe('One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven');
		expect(internationalWords(1_000_000_000)).toBe('One Billion');
		expect(internationalWords(1005)).toBe('One Thousand Five');
	});

	it('writes amounts with currency names', () => {
		expect(amountInWords(123450, currency('INR'), 'indian')).toBe('Rupees One Thousand Two Hundred Thirty-Four and Fifty Paise Only');
		expect(amountInWords(0, currency('INR'), 'indian')).toBe('Rupees Zero Only');
		expect(amountInWords(100, currency('USD'), 'international')).toBe('One US Dollar Only');
		expect(amountInWords(105, currency('USD'), 'international')).toBe('One US Dollar and Five Cents Only');
		expect(amountInWords(1500, currency('JPY'), 'international')).toBe('One Thousand Five Hundred Yen Only');
		expect(money(123456789, currency('INR'))).toBe('₹12,34,567.89');
		expect(money(123456789, currency('USD'))).toBe('$1,234,567.89');
		expect(money(-40, currency('INR'))).toBe('-₹0.40');
	});
});

describe('GST', () => {
	it('validates GSTINs with the checksum', () => {
		expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
		expect(validateGstin('27AAPFU0939F1ZV')).toEqual({ ok: true, state: '27' });
		expect(validateGstin(' 27aapfu0939f1zv ')).toEqual({ ok: true, state: '27' });
		expect(validateGstin('27AAPFU0939F1ZX').message).toMatch(/checksum/);
		expect(validateGstin('27AAPFU0939F1Z').message).toMatch(/15 characters/);
		expect(validateGstin('').ok).toBe(true);
	});

	it('defaults new invoices to 18% and flags rates that do not fit the invoice date', () => {
		expect(blankDoc().items[0]!.tax).toBe(18);
		expect(gstRateNote(18, '2025-10-01')).toBeNull();
		expect(gstRateNote(12, '2025-09-01')).toBeNull();
		expect(gstRateNote(12, '2025-10-01')).toMatch(/^12% was replaced on 22 Sep 2025/);
		expect(gstRateNote(40, '2025-09-01')).toBe('40% only applies to invoices dated from 22 Sep 2025.');
		expect(gstRateNote(7, '2025-10-01')).toBe('7% isn’t a GST slab — check the rate. Slabs on this date: 0, 0.25, 3, 5, 18 and 40%.');
		// An empty date means today.
		expect(gstRateNote(28, '', new Date(2026, 0, 5))).toMatch(/^28% was replaced/);
	});

	it('splits CGST + SGST within a state, IGST across states', () => {
		const t = computeTotals(sampleDoc());
		expect(t.split).toBe('intra');
		expect(t.lines.map((l) => [l.amount, l.discount, l.taxable, l.tax, l.total])).toEqual([
			[20000, 2000, 18000, 3240, 21240],
			[5000, 0, 5000, 250, 5250]
		]);
		expect(t.taxes).toEqual([
			{ label: 'CGST @ 2.5%', rate: 2.5, amount: 125 },
			{ label: 'SGST @ 2.5%', rate: 2.5, amount: 125 },
			{ label: 'CGST @ 9%', rate: 9, amount: 1620 },
			{ label: 'SGST @ 9%', rate: 9, amount: 1620 }
		]);
		expect([t.subtotal, t.discount, t.taxable, t.tax, t.roundOff, t.total]).toEqual([25000, 2000, 23000, 3490, 10, 26500]);

		const inter = computeTotals(sampleDoc({ buyer: { ...sampleDoc().buyer, state: '29' } }));
		expect(inter.split).toBe('inter');
		expect(inter.taxes.map((x) => [x.label, x.amount])).toEqual([
			['IGST @ 5%', 250],
			['IGST @ 18%', 3240]
		]);
		const pos = computeTotals(sampleDoc({ placeOfSupply: '07' }));
		expect(pos.split).toBe('inter');

		const ut = computeTotals(sampleDoc({ seller: { ...sampleDoc().seller, state: '04' }, buyer: { ...sampleDoc().buyer, state: '04' } }));
		expect(ut.taxes.map((x) => x.label)).toContain('UTGST @ 9%');

		const vat = computeTotals(sampleDoc({ gst: false, taxLabel: 'VAT', roundOff: false }));
		expect(vat.split).toBe('none');
		expect(vat.taxes.map((x) => x.label)).toEqual(['VAT @ 5%', 'VAT @ 18%']);
		expect(vat.total).toBe(26490);
	});

	it('handles charges, part payments and receipts', () => {
		const t = computeTotals(sampleDoc({ charges: 40, amountPaid: 100, roundOff: false }));
		expect(t.total).toBe(26490 + 4000);
		expect(t.paid).toBe(10000);
		expect(t.balance).toBe(30490 - 10000);
		const r = computeTotals(sampleDoc({ kind: 'receipt' }));
		expect(r.paid).toBe(r.total);
		expect(r.balance).toBe(0);
	});
});

describe('document helpers', () => {
	it('numbers documents by financial year', () => {
		expect(financialYear(new Date(2026, 2, 31))).toBe('2025-26');
		expect(financialYear(new Date(2026, 3, 1))).toBe('2026-27');
		expect(formatDocNumber('INV-{FY}-{###}', 7, new Date(2025, 5, 1))).toBe('INV-2025-26-007');
		expect(formatDocNumber('{YYYY}/{MM}/{####}', 42, new Date(2025, 0, 9))).toBe('2025/01/0042');
		expect(nextSequence('INV-2025-26-007')).toBe(8);
		expect(nextSequence('ABC')).toBe(1);
		expect(prettyDate('2025-03-04')).toBe('4 Mar 2025');
	});

	it('cleans imported JSON', () => {
		expect(() => normalizeDoc({ hello: 1 })).toThrow(/not a Tiffin invoice/);
		const d = normalizeDoc({ schema: 'tiffin-invoice/1', kind: 'quotation', currency: 'XYZ', logo: 'https://evil.example/x.png', accent: 'red', items: [{ qty: '3', rate: 'abc' }] });
		expect(d.kind).toBe('quotation');
		expect(d.currency).toBe('INR');
		expect(d.logo).toBe('');
		expect(d.accent).toBe('#1d4ed8');
		expect(d.items[0]).toMatchObject({ qty: 3, rate: 0, description: '' });
	});

	it('builds UPI links', () => {
		expect(upiLink({ vpa: 'chai@okhdfc', name: 'Chai & Co', amount: 1234.5, note: 'Invoice INV-1' })).toBe('upi://pay?pa=chai@okhdfc&pn=Chai%20%26%20Co&am=1234.50&cu=INR&tn=Invoice%20INV-1');
		expect(validUpi('chai@okhdfc')).toBe(true);
		expect(validUpi('not a vpa')).toBe(false);
		// Without an amount the payer types one, so the link leaves it out rather than asking for ₹0.
		expect(upiLink({ vpa: ' chai@okhdfc ', name: 'Chai', amount: 0, note: '' })).toBe('upi://pay?pa=chai@okhdfc&pn=Chai&cu=INR');
		// The note stops at 50 characters, here in the middle of an emoji.
		expect(upiLink({ vpa: 'a.b@ybl', name: 'B', amount: 0, note: `${'x'.repeat(49)}😀` })).toMatch(/&tn=x{49}$/);
	});

	it('checks UPI IDs and amounts, and reads codes back', () => {
		expect(upiProblem('')).toBe('');
		for (const id of ['chai@okhdfcbank', '9876543210@ybl', '0001234567@HDFC0000001.ifsc.npci']) expect(upiProblem(id)).toBe('');
		expect(upiProblem('chai@gmail.com')).toMatch(/email/);
		for (const id of ['chai', 'chai@', '@ybl', 'chai shop@ybl']) expect(upiProblem(id)).toMatch(/name@bank/);
		expect(['', '250', '99.5', '₹1,50,000.75'].map(upiAmount)).toEqual([0, 250, 99.5, 150000.75]);
		expect(['0', '-5', '1.234', '1e3', 'ten', '100000000'].map(upiAmount)).toEqual(Array(6).fill(null));
		const payment = { vpa: 'chai@okhdfc', name: 'चाय & Co', amount: 99.5, note: 'Table 4 + tip' };
		expect(readUpi(upiLink(payment))).toEqual(payment);
		expect(readUpi('UPI://pay?pa=a.b@ybl')).toEqual({ vpa: 'a.b@ybl', name: '', amount: 0, note: '' });
		// Amounts in a form payment apps may read differently are shown, not interpreted.
		for (const [query, asks] of [['am=1,500', '1,500'], ['am=0x10', '0x10'], ['am=1e3', '1e3'], ['am=20&cu=usd', '20 USD']])
			expect(readUpi(`upi://pay?pa=a.b@ybl&${query}`)).toMatchObject({ amount: 0, asks });
		for (const text of ['https://example.com?pa=a@ybl', 'upi://pay?pn=Nobody', 'upi://payday?pa=a@ybl']) expect(readUpi(text)).toBeNull();
	});
});

describe('invoice PDF', () => {
	it('writes a tax invoice with totals, words, GST split and the rupee sign', { timeout: 30_000 }, async () => {
		const pdf = await invoicePdf(sampleDoc({ notes: 'Thank you!', terms: 'Pay within 15 days.', bank: { name: 'Chai Point Traders', account: '1234567890', ifsc: 'hdfc0001234', bank: 'HDFC Bank', branch: 'FC Road', swift: '' } }));
		const doc = await PDFDocument.load(pdf);
		expect(doc.getPageCount()).toBe(1);
		expect(doc.getTitle()).toBe('Tax Invoice INV-2025-26-007');
		const text = pdfText(pdf);
		for (const s of ['TAX INVOICE', 'INV-2025-26-007', 'Priya Kulkarni', 'GSTIN: 27AAPFU0939F1ZV', 'CGST @ 9%', 'SGST @ 2.5%', 'Rupees Two Hundred Sixty-Five Only', 'Masala chai (1 kg)', 'HDFC0001234', 'PAY WITH UPI', 'Thank you!', 'Page 1 of 1']) {
			expect(text, s).toContain(s);
		}
		// "₹265.00" is drawn as a vector rupee sign followed by the digits.
		expect(text).toContain('265.00');
	});

	it('writes a quotation in another currency, without GST', { timeout: 30_000 }, async () => {
		const doc = sampleDoc({
			kind: 'quotation',
			currency: 'USD',
			gst: false,
			taxLabel: 'VAT',
			words: 'international',
			seller: { ...sampleDoc().seller, gstin: '' },
			buyer: { ...sampleDoc().buyer, name: 'Acme Corp' },
			items: [{ description: 'Website redesign', hsn: '', qty: 1, unit: '', rate: 1250000, discount: 0, tax: 0 }]
		});
		const text = pdfText(await invoicePdf(doc));
		for (const s of ['QUOTATION', 'Acme Corp', 'Website redesign', '1,250,000.00', 'One Million Two Hundred Fifty Thousand']) expect(text, s).toContain(s);
		expect(text).not.toContain('GSTIN');
		expect(text).not.toContain('Rupees');
	});

	it('flows long item lists onto more pages', { timeout: 30_000 }, async () => {
		const items = Array.from({ length: 70 }, (_, i) => ({ description: `Item ${i + 1}`, hsn: '9983', qty: 1, unit: '', rate: 10, discount: 0, tax: 18 }));
		const pdf = await invoicePdf(sampleDoc({ items }));
		const doc = await PDFDocument.load(pdf);
		expect(doc.getPageCount()).toBeGreaterThan(1);
		const text = pdfText(pdf);
		expect(text).toContain('Item 70');
		expect(text).toContain(`Page 2 of ${doc.getPageCount()}`);
	});

	it('explains characters the PDF font cannot print', async () => {
		await expect(invoicePdf(sampleDoc({ buyer: { ...sampleDoc().buyer, name: 'प्रिया' } }))).rejects.toThrow(/can't print/);
		// Latin accents are fine.
		await expect(invoicePdf(sampleDoc({ buyer: { ...sampleDoc().buyer, name: 'Zoë Müller' } }))).resolves.toBeInstanceOf(Uint8Array);
	});

	it('prints names, addresses and items in India’s scripts with Tiffin’s fonts', { timeout: 60_000 }, async () => {
		const buyer = { ...sampleDoc().buyer, name: 'प्रिया क्षत्रिय', address: 'शिवाजी नगर, पुणे' };
		const doc = sampleDoc({ buyer, items: [{ description: 'மசாலா டீ (1 கிலோ)', hsn: '0902', qty: 2, unit: 'kg', rate: 450, discount: 0, tax: 5 }] });
		const text = (await pdfLines(await invoicePdf(doc, ctx())))[0]!.join('\n');
		for (const s of ['प्रिया क्षत्रिय', 'शिवाजी नगर, पुणे', 'மசாலா டீ (1 கிலோ)', 'TAX INVOICE', '₹945.00']) expect(text, s).toContain(s);
		await expect(invoicePdf(sampleDoc({ notes: 'Thanks 🙏' }), ctx())).rejects.toThrow(/can’t print “🙏”/);
	});
});

describe('amounts in invoice PDFs', () => {
	const ELSEWHERE = { ...sampleDoc().buyer, state: '29' };
	/** One large line and one small, with every column in use or as few as possible. */
	const large = (rate: number, every: boolean, over: Partial<InvoiceDoc> = {}) => sampleDoc({
		roundOff: false,
		items: [
			{ description: 'Plant and machinery for the new line', hsn: every ? '84571020' : '', qty: 1, unit: 'pcs', rate, discount: every ? 12.5 : 0, tax: 18 },
			{ description: 'Installation', hsn: every ? '998732' : '', qty: 12, unit: 'days', rate: rate / 1000, discount: 0, tax: 5 }
		],
		...(every ? { charges: rate / 100, chargesLabel: 'Packing, forwarding, insurance and special handling charges', amountPaid: rate / 2 } : {}),
		...over
	});
	/** Texts on one line with less than about a space between them. */
	const crowded = async (doc: InvoiceDoc) => (await pdfBoxes(await invoicePdf(doc))).flatMap((page) => page.flatMap((a, i) => page.slice(i + 1).flatMap((b) => {
		const lines = Math.min(a.y + 0.7 * a.size, b.y + 0.7 * b.size) - Math.max(a.y - 0.2 * a.size, b.y - 0.2 * b.size);
		const between = Math.max(b.x0 - a.x1, a.x0 - b.x1);
		return lines > 0.5 && between < 2.9 ? [`${a.text} | ${b.text}: ${between.toFixed(1)}`] : [];
	})));

	it.each(['invoice', 'quotation', 'receipt'] as const)('keeps up to ₹999 crore apart in every column: %s', { timeout: 60_000 }, async (kind) => {
		for (const rate of [12_345_678, 987_654_321, 9_990_000_000])
			for (const every of [false, true]) {
				const vat = { gst: false, taxLabel: 'VAT' };
				for (const over of [{}, { buyer: ELSEWHERE }, { words: 'international' as const }, { ...vat, currency: 'USD' }, { ...vat, currency: 'AED' }, { ...vat, currency: 'LKR', taxLabel: 'Goods & Services Tax' }])
					expect(await crowded(large(rate, every, { kind, ...over })), `${rate} ${every} ${JSON.stringify(over)}`).toEqual([]);
			}
	});

	it('keeps ₹999 crore at the usual type size, and longer amounts readable', { timeout: 30_000 }, async () => {
		const sizes = async (currency: string) => {
			const page = (await pdfBoxes(await invoicePdf(large(9_990_000_000, true, { currency }))))[0]!;
			return ['84571020', 'Tax rate'].map((text) => page.find((b) => b.text === text)!.size);
		};
		const [rupees, gst] = await sizes('INR');
		expect(rupees).toBeGreaterThan(8.9);
		expect(gst).toBe(7.5);
		const [dirhams, vat] = await sizes('AED');
		expect(dirhams).toBeGreaterThan(8);
		expect(vat).toBeGreaterThan(6);
	});

	it('leaves everyday invoices where they were', async () => {
		const items = [
			{ description: 'Plant and machinery for the new line', hsn: '84571020', qty: 1, unit: 'pcs', rate: 4_567_890.5, discount: 12.5, tax: 18 },
			{ description: 'Maintenance', hsn: '99871500', qty: 12, unit: 'months', rate: 45_000, discount: 0, tax: 18 }
		];
		const page = (await pdfBoxes(await invoicePdf(sampleDoc({ items, roundOff: false }))))[0]!;
		const line = (text: string) => page.filter((b) => b.y === page.find((c) => c.text === text)!.y).map((b) => `${b.text} → ${b.x1.toFixed(2)}`);
		// Recorded when the columns had fixed widths. A code and "12 months" 4 points apart are fine as they are.
		expect(line('84571020')).toEqual(['1 → 50.00', 'Plant and machinery for the → 173.05', '84571020 → 228.31', '1 pcs → 274.28', '₹45,67,890.50 → 338.28', '12.5% → 372.28', '₹39,96,904.19 → 442.28', '18% → 476.28', '₹47,16,346.95 → 550.28']);
		expect(line('99871500')).toEqual(['2 → 50.00', 'Maintenance → 114.52', '99871500 → 228.31', '12 months → 274.28', '₹45,000.00 → 338.28', '₹5,40,000.00 → 442.28', '18% → 476.28', '₹6,37,200.00 → 550.28']);
		expect(line('Subtotal')).toEqual(['Subtotal → 364.30', '₹51,07,890.50 → 549.28']);
		expect(line('₹8,16,642.76')).toEqual(['18% → 59.01', '₹45,36,904.19 → 140.51', '₹4,08,321.38 → 192.77', '₹4,08,321.38 → 245.02', '₹8,16,642.76 → 297.28']);
	});

	it('fits amounts in Tiffin’s fonts too', { timeout: 60_000 }, async () => {
		const pdf = await invoicePdf(large(9_990_000_000, true, { buyer: { ...sampleDoc().buyer, name: 'प्रिया' } }), ctx());
		const pt = 72 / 25.4;
		const texts = (await pdfPlaces(pdf))[0]!.text;
		const row = texts.filter((b) => Math.abs(b.y - texts.find((c) => c.str === '84571020')!.y) < 0.1).sort((a, b) => a.x - b.x);
		expect(row.map((b) => b.str)).toEqual(expect.arrayContaining(['₹9,99,00,00,000.00', '₹8,74,12,50,000.00', '₹10,31,46,75,000.00']));
		row.slice(1).forEach((b, i) => expect((b.x - row[i]!.x - row[i]!.width) * pt, `${row[i]!.str} | ${b.str}`).toBeGreaterThan(5));
	});
});
