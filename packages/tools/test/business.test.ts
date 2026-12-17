import { describe, expect, it } from 'vitest';
import { freelanceRate, grossPay, type PayInput } from '../src/lib/earnings';
import { campaign, revenueProjection } from '../src/lib/sales';
import { breakEven, comparePacks, pricing, type PriceInput } from '../src/lib/trade';

describe('pack comparison and pricing in minor units', () => {
	const a = { unit: 'g', size: '750', price: '120', discount: '10', extra: '20' };
	const b = { unit: 'g', size: '500', price: '60', discount: '0', extra: '0' };
	it('stacks discounts before rounding, normalises weight and preserves ties', () => {
		expect(comparePacks('INR', [a, b, { ...a, size: '0.75', unit: 'kg' }])).toMatchObject({
			base: 'kg',
			rows: [
				{ net: 8640, perUnit: 11520, best: true, saving: 3360 },
				{ net: 6000, perUnit: 12000, best: false },
				{ net: 8640, perUnit: 11520, best: true }
			]
		});
		const deals = comparePacks('JPY', [
			{ ...a, size: '1', unit: 'dozen', price: '2', discount: '25', extra: '25' },
			{ ...b, size: '13', unit: 'item', price: '1' }
		]);
		expect(deals.rows.map((r) => [r.net, r.best])).toEqual([[1, false], [1, true]]);
		expect(comparePacks('USD', [{ ...a, discount: '100' }, b]).rows[0]?.perUnit).toBe(0);
	});
	it('does not compare unrelated dimensions or divide by zero', () => {
		for (const bad of [{ unit: 'ml' }, { unit: 'item' }, { size: '0' }, { price: '1.234' }, { extra: '101' }, { discount: '-1' }])
			expect(() => comparePacks('USD', [a, { ...b, ...bad }])).toThrow();
	});
	const known: PriceInput = { solve: 'rates', basis: 'margin', cost: '80', price: '100', target: '20' };
	it('uses the sale as the margin denominator and cost for markup, including losses and zeros', () => {
		expect(pricing('USD', known)).toMatchObject({ margin: 20, markup: 25, profit: 2000 });
		expect(pricing('USD', { ...known, cost: '100', price: '80' })).toMatchObject({ margin: -25, markup: -20 });
		expect(pricing('USD', { ...known, price: '0' })).toMatchObject({ margin: null, markup: -100 });
		expect(pricing('USD', { ...known, cost: '0' })).toMatchObject({ margin: 100, markup: null });
	});
	it('solves both directions without rounding the profit below target', () => {
		expect(pricing('INR', { ...known, solve: 'price' }).price).toBe(10000);
		expect(pricing('INR', { ...known, solve: 'cost', basis: 'markup', target: '25' }).cost).toBe(8000);
		expect(pricing('JPY', { ...known, solve: 'price', target: '33.33' }).price).toBe(120);
		expect(pricing('JPY', { ...known, solve: 'cost', basis: 'markup', target: '50' }).cost).toBe(66);
		expect(() => pricing('USD', { ...known, solve: 'price', target: '100' })).toThrow(/100%/);
	});
	it('finds the first whole unit, and distinguishes zero overhead from no possible recovery', () => {
		expect(breakEven('INR', '1000', '3.45', '1.80', '606')).toMatchObject({
			contribution: 165, required: 607, revenue: 209415, profit: 155, plannedProfit: -10
		});
		expect(breakEven('EUR', '0.21', '0.10', '0.03', '').required).toBe(3);
		expect(breakEven('EUR', '0', '0', '0', '0')).toMatchObject({ required: 0, plannedProfit: 0, ratio: null });
		for (const price of ['5', '4']) expect(breakEven('USD', '1', price, '5', '').required).toBeNull();
		for (const fixed of ['', '1e4', 'Infinity', 'NaN', '-1']) expect(() => breakEven('USD', fixed, '1', '0', '')).toThrow();
		expect(() => breakEven('USD', '9999999999', '99999999.99', '99999999.98', '')).toThrow(/too large/);
	});
});

describe('gross income and cost of time', () => {
	const pay: PayInput = {
		base: '20.25', period: 'Hour', hours: '37.5', weeks: '48', commission: 'above',
		sales: '50000', threshold: '30000', rate: '5', fee: '1.25', count: '10'
	};
	it('pays only on excess sales and converts using paid weeks, not a fixed work year', () => {
		const result = grossPay('USD', pay);
		expect(result).toMatchObject({ salary: 3645000, commission: 100000, gross: 3745000, hours: 1800 });
		expect(result.rows.find((r) => r.period === 'Month')?.gross).toBe(312083);
		expect(grossPay('USD', { ...pay, sales: '5000' }).commission).toBe(0);
		expect(grossPay('USD', { ...pay, base: '0', commission: 'flat' }).gross).toBe(1250);
		expect(grossPay('USD', { ...pay, period: 'Year', base: '36000', commission: 'sales' }).gross).toBe(3850000);
		expect(() => grossPay('USD', { ...pay, weeks: '0' })).toThrow(/Weeks/);
	});
	it('covers overhead and time off the clock with the smallest sufficient rate', () => {
		const input = { income: '50000', overhead: '250', expenses: '1000', weeks: '50', hours: '40', nonBillable: '11' };
		expect(freelanceRate('USD', input)).toMatchObject({ hours: 1450, costs: 400000, revenue: 5400000, hourly: 3725, afterCosts: 5001250 });
		expect(() => freelanceRate('USD', { ...input, nonBillable: '40' })).toThrow(/billable/);
	});
});

describe('manually entered sales and campaigns', () => {
	it('separates ad spend from total acquisition cost and missing counts from true zeros', () => {
		const input = { spend: '100', revenue: '300', extra: '50', impressions: '10000', clicks: '100', customers: '5', conversions: '10' };
		expect(campaign('USD', input)).toEqual({
			cpc: 100, cpm: 1000, cpa: 1000, cac: 3000, cost: 15000, net: 15000,
			ctr: 1, conversionRate: 10, roas: 3, roi: 100
		});
		expect(campaign('USD', { ...input, spend: '0', clicks: '0', impressions: '', revenue: '0' }))
			.toMatchObject({ cpc: 'No clicks', cpm: 'Enter impressions', roas: 'No ad spend', cpa: 0, roi: -100 });
		expect(campaign('USD', { ...input, spend: '', revenue: '' }))
			.toMatchObject({ cpc: 'Enter ad spend', cac: 'Enter spend and other costs', cost: null, net: null });
		expect(() => campaign('USD', { ...input, customers: '1.5' })).toThrow(/whole/);
	});
	it('compounds the unrounded unit trend, prices whole units and keeps scenarios independent', () => {
		const scenario = { price: '1.01', volume: '3', growth: '10' };
		const [up, down] = revenueProjection('GBP', '4', [scenario, { ...scenario, growth: '-100' }]);
		expect(up?.rows.map((row) => row.volume)).toEqual([3, 3, 4, 4]);
		expect(up?.total).toBe(1414);
		expect(down?.total).toBe(303);
		expect(() => revenueProjection('USD', '60', [scenario, { ...scenario, growth: '100' }])).toThrow(/too large/);
	});
});
