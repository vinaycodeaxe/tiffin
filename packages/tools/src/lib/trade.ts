import { phrase, renderMessage, ToolError, uiLabel } from '@tiffin/core';
import { basisPoints, checkedTotal, divide, requireCurrency, units, whole } from './amounts';
import { whatPercent } from './percent';
import { category } from './units';

export const PACK_UNITS = [
	...['mass', 'volume', 'length'].flatMap((id) => {
		const group = category(id)!;
		return group.units
			.filter((u) => ['g', 'kg', 'oz', 'lb', 'ml', 'l', 'cm', 'm'].includes(u.id))
			.map((u) => ({ ...u, base: group.base === 'l' ? 'L' : group.base }));
	}),
	{ id: 'item', label: 'Item', symbol: 'item', base: 'item', factor: 1 },
	{ id: 'dozen', label: 'Dozen', symbol: 'dozen', base: 'item', factor: 12 }
];
export const MAX_PACKS = 8;

export interface Pack {
	size: string;
	unit: string;
	price: string;
	discount: string;
	extra: string;
}

export function comparePacks(code: string, packs: Pack[]) {
	const { decimals } = requireCurrency(code);
	if (packs.length < 2 || packs.length > MAX_PACKS) throw new ToolError(phrase('Compare 2 to {MAX_PACKS} packs.', { MAX_PACKS }));
	const rows = packs.map((pack, i) => {
		const name = phrase('Pack {index}', { index: i + 1 });
		const u = PACK_UNITS.find((u) => u.id === pack.unit);
		if (!u) throw new ToolError(phrase('{name}: choose a unit.', { name }));
		const size = units(pack.size, u.base === 'item' ? 0 : 3, phrase('{name} size', { name }));
		if (!size) throw new ToolError(phrase('{name}: enter a size greater than zero.', { name }));
		const price = units(pack.price, decimals, phrase('{name} price', { name }));
		const first = basisPoints(pack.discount, phrase('{name} discount', { name }));
		const second = basisPoints(pack.extra, phrase('{name} extra discount', { name }));
		const net = divide(BigInt(price) * BigInt(10000 - first) * BigInt(10000 - second), 10000n ** 2n);
		// All supported factors, including ounces, have at most 12 decimal places.
		const quantity = BigInt(size) * BigInt(Math.round(u.factor * 1e12)) * (u.base === 'item' ? 1000n : 1n);
		const perUnit = checkedTotal(net * 1e15 / Number(quantity));
		return { name: renderMessage(name), base: u.base, net, saving: price - net, quantity, perUnit };
	});
	const base = rows[0]!.base;
	if (rows.some((row) => row.base !== base))
		throw new ToolError('Choose compatible units. Compare weight, volume, length or item counts separately.');
	// Compare exact ratios, not rounded unit prices: a large pack may cost less than a cent per item.
	const compare = (a: typeof rows[number], b: typeof rows[number]) => BigInt(a.net) * b.quantity - BigInt(b.net) * a.quantity;
	const best = rows.reduce((a, b) => compare(a, b) <= 0n ? a : b);
	return { base, rows: rows.map((row) => ({ ...row, best: compare(row, best) === 0n })) };
}

export interface PriceInput {
	solve: 'rates' | 'price' | 'cost';
	basis: 'margin' | 'markup';
	cost: string;
	price: string;
	target: string;
}

export function pricing(code: string, input: PriceInput) {
	const { decimals } = requireCurrency(code);
	let cost = input.solve === 'cost' ? 0 : units(input.cost, decimals, uiLabel('Cost'));
	let price = input.solve === 'price' ? 0 : units(input.price, decimals, 'Selling price');
	if (input.solve !== 'rates') {
		const margin = input.basis === 'margin';
		const target = basisPoints(input.target, 'Target', margin ? -10000 : -99.99, margin ? 100 : 10000);
		// Minimum sale or maximum affordable cost that still achieves the requested percentage.
		const numerator = BigInt(margin ? 10000 : 10000 + target);
		const denominator = BigInt(margin ? 10000 - target : 10000);
		if (input.solve === 'price') {
			if (!cost) throw new ToolError('A zero cost gives no unique target price. Enter a positive cost or compare known prices.');
			if (!denominator) throw new ToolError('A 100% margin is not possible with a positive cost. Lower the target.');
			price = divide(BigInt(cost) * numerator, denominator, 'up');
		} else {
			if (!price) throw new ToolError('Enter a positive selling price to find a target cost.');
			cost = divide(BigInt(price) * denominator, numerator, 'down');
			if (!margin && !cost) throw new ToolError('No positive cost in this currency can meet that markup. Lower the target or raise the price.');
		}
	}
	const profit = price - cost;
	return { price, cost, profit, margin: whatPercent(profit, price), markup: whatPercent(profit, cost) };
}

export function breakEven(code: string, fixedCost: string, sellingPrice: string, variableCost: string, planned: string) {
	const { decimals } = requireCurrency(code);
	const fixed = units(fixedCost, decimals, 'Fixed costs');
	const price = units(sellingPrice, decimals, 'Selling price');
	const contribution = price - units(variableCost, decimals, uiLabel('Variable cost'));
	const required = !fixed ? 0 : contribution <= 0 ? null : divide(BigInt(fixed), BigInt(contribution), 'up');
	const plan = planned.trim() ? whole(planned, uiLabel('Planned sales'), 0, 9999999999) : null;
	return {
		contribution,
		ratio: whatPercent(contribution, price),
		required,
		revenue: required === null ? null : checkedTotal(required * price),
		profit: required === null ? null : checkedTotal(required * contribution - fixed),
		plannedProfit: plan === null ? null : checkedTotal(plan * contribution - fixed)
	};
}
