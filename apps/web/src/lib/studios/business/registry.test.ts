import { expect, it } from 'vitest';
import { searchTools, toolBySlug } from '../../registry';

it('finds distinct commercial tasks and both private billing workflows without displacing shared calculators', () => {
	for (const [query, slug] of [
		['unit price', 'shopping-comparison'],
		['markup calculator', 'pricing-calculator'],
		['breakeven', 'break-even-planner'],
		['salary', 'pay-and-commission-calculator'],
		['billable hours', 'freelance-rate-planner'],
		['ROAS', 'campaign-metrics'],
		['sales forecast', 'revenue-projection'],
		['simple interest', 'investment-return-comparison'],
		['savings target', 'savings-goal-planner'],
		['inflation', 'purchasing-power-calculator'],
		['packing slip', 'packing-list'],
		['supplier order', 'purchase-order'],
		['credit note', 'invoice-generator'],
		['timesheet', 'invoice-generator'],
		['SIP', 'sip-calculator'],
		['EMI', 'emi-calculator'],
		['GST', 'gst-calculator'],
		['percentage', 'percentage-calculator'],
		['unit converter', 'unit-converter']
	] as const) {
		expect(searchTools(query, 1)[0]?.id, query).toBe(toolBySlug(slug)!.id);
	}
	expect(searchTools('markup', 4).map((t) => t.id)).toEqual(
		expect.arrayContaining(['image.screenshot', 'calc.pricing'])
	);
});
