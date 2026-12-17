import { describe, expect, it } from 'vitest';
import { creditNote, hourlyInvoice, packingList, purchaseOrder } from '../src/lib/business-docs';
import { businessPdf } from '../src/lib/business-pdf';
import { ctx, pdfLines } from './helpers';

const heading = { reference: 'REF-42', date: '2026-05-16', from: 'Acme', to: 'Meera\nPune' };
const item = { description: 'Black tea', quantity: '1.5', unit: 'kg', price: '3.33' };
const delivery = { address: 'Shop 5', requested: '2026-06-01', freight: '0.10', tax: '0.25', terms: 'Pay on delivery' };

describe('purchasing and shipping documents', () => {
	it('rounds each purchase line once, then adds delivery and tax in the selected currency', () => {
		const doc = purchaseOrder('USD', heading, [item, item, { ...item, price: '0' }], delivery);
		expect(doc.rows.map((r) => r.at(-1))).toEqual(['5.00', '5.00', '0.00']);
		expect(doc.totals).toEqual([['Subtotal', '10.00'], ['Freight', '0.10'], ['Tax', '0.25'], ['Order total', '10.35']]);
		expect(() => purchaseOrder('JPY', heading, [item], delivery)).toThrow(/no decimals/);
		expect(() => purchaseOrder('USD', heading, [item], { ...delivery, requested: '2026-05-15' })).toThrow(/delivery date/);
		expect(() => purchaseOrder('INR', heading, [{ ...item, price: '9999999999', quantity: '999999.99' }], delivery)).toThrow(/too large/);
	});
	it('omits every price field, even if the input line also has a price', () => {
		const line = { ...item, packed: false, parcel: 'B7' };
		const result = packingList(heading, [line, { ...line, packed: true }], '');
		expect(result.rows).toEqual([['Black tea', '1.5 kg', 'B7', '[ ]'], ['Black tea', '1.5 kg', 'B7', '[x]']]);
		expect(JSON.stringify(result)).not.toMatch(/price|subtotal|currency|invoice|3\.33/i);
		expect(() => packingList(heading, [{ ...line, quantity: '0' }], '')).toThrow(/positive/);
	});
	it('wraps rather than truncating, repeats line headings, and preserves Indian text in the PDF', { timeout: 30000 }, async () => {
		const items = Array.from({ length: 60 }, (_, i) => ({ ...item, description: `${i + 1} ${'Whole leaf '.repeat(10)}चाय` }));
		const pdf = await businessPdf(purchaseOrder('INR', heading, items, delivery), ctx());
		const pages = await pdfLines(pdf);
		expect(pages.length).toBeGreaterThan(1);
		const text = pages.flat().join('\n');
		expect(text.match(/चाय/g)).toHaveLength(60);
		expect(text.match(/Unit price/g)!.length).toBeGreaterThan(1);
		expect(text).toContain('Pay on delivery');
		expect(text).toContain('300.35');
	});
});

describe('private billing', () => {
	const entry = { date: '2026-05-15', description: 'Consulting', hours: '3', minutes: '45', rate: '250.25' };
	it('charges exact minutes at each rate before summarising time and line totals', () => {
		const result = hourlyInvoice('INR', heading, [entry, { ...entry, hours: '0', minutes: '15', rate: '0.02' }], '');
		expect(result.rows[0]).toEqual(['2026-05-15', 'Consulting', '3h 45m', '250.25', '938.44']);
		expect(result.totals).toEqual([['Entries', '2'], ['Total time', '4h 00m'], ['Amount due', '938.45']]);
		for (const bad of [{ hours: '0', minutes: '0' }, { minutes: '60' }, { hours: '24' }, { rate: '1.005' }])
			expect(() => hourlyInvoice('INR', heading, [{ ...entry, ...bad }], '')).toThrow();
	});
	it('links credits to a distinct dated invoice and never credits beyond its remaining value', () => {
		const invoice = { number: 'INV-1', date: '2026-04-01', total: '100', previous: '10.01' };
		const line = { reason: 'Return', amount: '89.99' };
		const result = creditNote('USD', heading, invoice, [line]);
		expect(result.details).toContainEqual(['Original invoice', 'INV-1']);
		expect(result.rows).toEqual([['Return', '-89.99']]);
		expect(result.totals.at(-1)).toEqual(['Adjusted invoice value', '0.00']);
		for (const bad of [{ number: '' }, { number: 'REF-42' }, { date: '2027-02-01' }, { previous: '10.02' }])
			expect(() => creditNote('USD', heading, { ...invoice, ...bad }, [line])).toThrow();
		for (const bad of [{ reason: '' }, { amount: '0' }, { amount: '-1' }])
			expect(() => creditNote('USD', heading, invoice, [{ ...line, ...bad }])).toThrow();
	});
});
