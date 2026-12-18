import { english, phrase, renderMessage, ToolError, uiLabel, type Translator } from '@tiffin/core';
import { basisPoints, checkedTotal, divide, requireCurrency, units, whole } from './amounts';

export interface CampaignInput {
	spend: string;
	extra: string;
	revenue: string;
	impressions: string;
	clicks: string;
	conversions: string;
	customers: string;
}

export function campaign(code: string, input: CampaignInput, tr: Translator = english) {
	const { decimals } = requireCurrency(code);
	const amount = (s: string, name: string) => s.trim() ? units(s, decimals, name) : null;
	const count = (s: string, name: string) => s.trim() ? whole(s, name, 0, 9999999999) : null;
	if (!Object.values(input).some((s) => s.trim())) throw new ToolError('Enter at least one campaign total.');
	const spend = amount(input.spend, 'Ad spend');
	const extra = amount(input.extra, uiLabel('Other costs'));
	const revenue = amount(input.revenue, uiLabel('Revenue'));
	const views = count(input.impressions, 'Impressions');
	const clicks = count(input.clicks, 'Clicks');
	const conversions = count(input.conversions, 'Conversions');
	const customers = count(input.customers, 'New customers');
	const cost = spend === null || extra === null ? null : spend + extra;
	const net = cost === null || revenue === null ? null : revenue - cost;
	function ratio(n: number | null, d: number | null, numerator: string, denominator: string, scale = 1) {
		if (d === null) return tr('Enter {field}', { field: tr(denominator) });
		if (d === 0) return tr('No {field}', { field: tr(denominator) });
		if (n === null) return tr('Enter {field}', { field: tr(numerator) });
		return checkedTotal(n * scale / d);
	}
	return {
		cost, net,
		cpc: ratio(spend, clicks, uiLabel('ad spend'), uiLabel('clicks')),
		cpm: ratio(spend, views, uiLabel('ad spend'), uiLabel('impressions'), 1000),
		cpa: ratio(spend, conversions, uiLabel('ad spend'), uiLabel('conversions')),
		cac: ratio(cost, customers, uiLabel('spend and other costs'), uiLabel('new customers')),
		ctr: ratio(clicks, views, uiLabel('clicks'), uiLabel('impressions'), 100),
		conversionRate: ratio(conversions, clicks, uiLabel('conversions'), uiLabel('clicks'), 100),
		roas: ratio(revenue, spend, uiLabel('revenue'), uiLabel('ad spend')),
		roi: ratio(net, cost, uiLabel('revenue'), uiLabel('costs'), 100)
	};
}

export interface Scenario {
	volume: string;
	growth: string;
	price: string;
}

export function revenueProjection(code: string, months: string, scenarios: Scenario[]) {
	const { decimals } = requireCurrency(code);
	const count = whole(months, 'Months', 1, 60);
	if (scenarios.length < 2 || scenarios.length > 4) throw new ToolError('Compare 2 to 4 scenarios.');
	return scenarios.map((input, index) => {
		const name = phrase('Scenario {index}', { index: index + 1 });
		const price = units(input.price, decimals, phrase('{name} price', { name }));
		const volume = whole(input.volume, phrase('{name} starting volume', { name }), 0, 9999999999);
		const growth = basisPoints(input.growth, phrase('{name} monthly growth', { name }), -100, 100);
		const factor = BigInt(10000 + growth);
		let trend = BigInt(volume);
		let scale = 1n;
		let sales = 0;
		let total = 0;
		const rows = Array.from({ length: count }, (_, i) => {
			// Keep the unrounded trend for the next month; only sell whole units.
			const volume = divide(trend, scale);
			const revenue = checkedTotal(volume * price);
			total = checkedTotal(total + revenue);
			sales = checkedTotal(sales + volume);
			trend *= factor;
			scale *= 10000n;
			return { month: i + 1, volume, revenue, total };
		});
		return { name: renderMessage(name), sales, total, price, growth: growth / 100, rows };
	});
}
