import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { draw, type Draw } from '../src/lib/draw';
import { numberForms } from '../src/lib/numwords';
import { decimal, exact } from '../src/lib/rational';
import { electricityCost, fuelCost } from '../src/lib/usage-cost';
import { chance, pickEntry, sliceLabel, slicePath, stopAngle, TINTS, wheelEntries, wheelSlices } from '../src/lib/wheel';

describe('random draws', () => {
	const range: Draw = { mode: 'numbers', min: '-0.02', max: '0.02', places: 2, padding: 3 };

	it('samples inclusive discrete ranges without allocating the range or repeating a value', () => {
		expect(draw(range, '5', true).sort()).toEqual(['-000.01', '-000.02', '000.00', '000.01', '000.02']);
		expect(draw({ ...range, min: '5', max: '5' }, '2', false)).toEqual(['005.00', '005.00']);
		const large = draw({ ...range, min: '-999999999', max: '999999999', places: 0 }, '1000', true);
		expect(new Set(large).size).toBe(1000);
		expect(large.every((s) => Number(s) >= -999999999 && Number(s) <= 999999999)).toBe(true);
		expect(() => draw(range, '6', true)).toThrow(/distinct/);
		expect(() => draw({ ...range, max: '-1' }, '1', false)).toThrow(/minimum/);
		expect(() => draw({ ...range, min: '.001' }, '1', false)).toThrow(/decimal/);
		expect(() => draw({ ...range, max: '50000000' }, '1', false)).toThrow(/possible values/);
	});

	it('preserves duplicate tickets in a shuffle, but not in a distinct list draw', () => {
		const list: Draw = { mode: 'list', text: 'a\n b \r\nb\n\nc' };
		expect(draw(list, '3', true).sort()).toEqual(['a', 'b', 'c']);
		expect(draw({ ...list, mode: 'shuffle' }, '', false).sort()).toEqual(['a', 'b', 'b', 'c']);
		expect(draw({ ...list, text: 'only' }, '3', false)).toEqual(['only', 'only', 'only']);
		expect(() => draw(list, '4', true)).toThrow(/distinct/);
		for (const text of ['\n ', 'x'.repeat(201), 'x\n'.repeat(1001), 'a'.repeat(50001)])
			expect(() => draw({ ...list, text }, '1', false)).toThrow(ToolError);
	});

	it('rolls and flips only on the requested scale, with bounded counts', () => {
		const dice = draw({ mode: 'dice', sides: 6 }, '10', false);
		expect(dice).toHaveLength(10);
		expect(dice.every((v) => /^[1-6]$/.test(v))).toBe(true);
		expect(draw({ mode: 'coin' }, '10', false).every((v) => ['Heads', 'Tails'].includes(v))).toBe(true);
		for (const count of ['0', '1001', '2.2', '1e2', '-4'])
			expect(() => draw({ mode: 'coin' }, count, false)).toThrow(ToolError);
	});
});

describe('spin the wheel', () => {
	const key = (name: string, repeat = 0) => JSON.stringify([name, repeat]);

	it('reads one entry per line and keeps repeats apart', () => {
		const { entries, error } = wheelEntries(' Asha \r\n\nBen\nAsha\n', { [key('Asha', 1)]: '3', [key('Gone')]: '9' });
		expect(error).toBe('');
		expect(entries).toEqual([
			{ key: key('Asha'), name: 'Asha', weight: 1 },
			{ key: key('Ben'), name: 'Ben', weight: 1 },
			{ key: key('Asha', 1), name: 'Asha', weight: 3 }
		]);
		expect(wheelEntries('\n \n')).toEqual({ entries: [], error: '' });
		const fails = (text: string, weights = {}) => renderMessage(wheelEntries(text, weights).error);
		expect(fails('x\n'.repeat(201))).toMatch(/200 entries. There are 201/);
		expect(fails(`ok\n${'x'.repeat(81)}`)).toMatch(/Entry 2 is too long/);
		for (const weight of ['0', '-1', '1.5', '1001', 'two']) expect(fails('Ben', { [key('Ben')]: weight })).toMatch(/“Ben” must be a whole number from 1 to 1000/);
		// The entries stay, or there would be nothing to correct the number in.
		expect(wheelEntries('Asha\nBen', { [key('Ben')]: '0' }).entries).toHaveLength(2);
	});

	it('gives every chance one ticket, so weights are exact', () => {
		const { entries } = wheelEntries('A\nB\nC', { [key('B')]: '3', [key('C')]: '2' });
		const wins = [0, 0, 0];
		for (let ticket = 0; ticket < 6; ticket++)
			wins[pickEntry(entries, (tickets) => (expect(tickets).toBe(6), ticket))]!++;
		expect(wins).toEqual([1, 3, 2]);
		expect(entries.map((e) => chance(e, entries))).toEqual(['17%', '50%', '33%']);
		expect(() => pickEntry([])).toThrow(/at least one/);
		// With the browser's own randomness every entry turns up, and nothing else does.
		const seen = new Set(Array.from({ length: 200 }, () => pickEntry(entries)));
		expect([...seen].sort()).toEqual([0, 1, 2]);
	});

	it('always stops with the winner under the pointer, clear of the lines', () => {
		const slices = wheelSlices(wheelEntries('A\nB\nC\nD', { [key('A')]: '1000' }).entries);
		for (const slice of slices)
			for (const within of [0, 0.5, 0.999]) {
				const from = 1234.5;
				const to = stopAngle(slice, from, 5, within);
				expect(to).toBeGreaterThanOrEqual(from + 5 * 360);
				expect(to).toBeLessThan(from + 6 * 360);
				const top = (((-to % 360) + 360) % 360) / 360;
				expect(top).toBeGreaterThan(slice.from);
				expect(top).toBeLessThan(slice.to);
			}
	});

	it('covers the whole wheel with neighbours in different tints, for any number of entries', () => {
		for (let n = 1; n <= 40; n++) {
			const slices = wheelSlices(wheelEntries(Array.from({ length: n }, (_, i) => `n${i}`).join('\n')).entries);
			expect([slices[0]!.from, slices.at(-1)!.to]).toEqual([0, 1]);
			if (n > 1) slices.forEach((s, i) => expect(s.tint).not.toBe(slices[(i + 1) % n]!.tint));
			expect(Math.max(...slices.map((s) => s.tint))).toBeLessThan(TINTS);
		}
		// One arc can't draw a full circle: a single entry needs two.
		expect(slicePath({ from: 0, to: 1 }, 100).match(/A/g)).toHaveLength(2);
	});

	it('shortens a name to its slice without cutting an emoji in half, and drops it from a sliver', () => {
		expect(sliceLabel({ name: 'Asha', from: 0, to: 0.125 })!.text).toBe('Asha');
		const long = sliceLabel({ name: '👩‍👩‍👧'.repeat(40), from: 0, to: 0.1 })!;
		expect(long.text).toMatch(/^(👩‍👩‍👧)+…$/u);
		expect(sliceLabel({ name: 'Asha', from: 0, to: 0.001 })).toBeNull();
	});
});

describe('household and trip costs', () => {
	const appliance = { name: 'Fan', watts: '150', hours: '2' };
	const leg = { name: 'A', km: '100', kmPerLitre: '20', price: '95.25' };

	it('adds one fixed fee, not one per appliance or per day', () => {
		const plan = electricityCost([appliance], '30', '6.75', '15.50');
		expect(exact(plan.usage)).toBe('9');
		expect(decimal(plan.subtotal, 2)).toBe('60.75');
		expect(decimal(plan.total, 2)).toBe('76.25');
		const two = electricityCost([appliance, appliance], '30', '6.75', '15.50');
		expect(decimal(two.total, 2)).toBe('137');
		expect(electricityCost([{ ...appliance, hours: '0' }], '30', '2', '10').total.n).toBe(10n);
		expect(() => electricityCost([{ ...appliance, hours: '24.01' }], '1', '1', '0')).toThrow(/24 hours/);
		expect(() => electricityCost([appliance], '0', '1', '0')).toThrow(/days/);
		expect(() => electricityCost([appliance], '1', '-1', '0')).toThrow(/Tariff/);
	});

	it('applies each segment’s efficiency and price and rounds after summing', () => {
		const plan = fuelCost([leg, { ...leg, name: 'B', km: '60', kmPerLitre: '15' }]);
		expect(plan.distance && exact(plan.distance)).toBe('160');
		expect(exact(plan.usage)).toBe('9');
		expect(decimal(plan.total, 2)).toBe('857.25');
		const thirds = ['1', '1', '2'].map((price) => ({ ...leg, price, km: '1', kmPerLitre: '3' }));
		expect(exact(fuelCost(thirds).total)).toBe('4/3');
		expect(decimal(fuelCost([{ ...leg, km: '1', kmPerLitre: '1', price: '1.005' }]).total, 2)).toBe('1.01');
		expect(() => fuelCost([{ ...leg, kmPerLitre: '0' }])).toThrow(/positive/);
		expect(() => fuelCost([{ ...leg, price: 'Infinity' }])).toThrow(/price/);
		expect(() => fuelCost(Array(31).fill(leg))).toThrow(/30/);
	});
});

it('round trips canonical Roman and ordinal forms, rejecting ambiguous or out-of-range input', () => {
	expect(numberForms('mcmxciv')).toEqual({ number: 1994, roman: 'MCMXCIV', ordinal: '1994th' });
	expect(numberForms('3999').roman).toBe('MMMCMXCIX');
	expect(numberForms('21st').roman).toBe('XXI');
	expect(numberForms('CXII').ordinal).toBe('112th');
	for (const bad of ['IVX', 'IC', 'IIV', 'IIII', 'VX', 'MMMM', '0', '4000', '-1', '1.1', '11st', 'x'.repeat(1000)])
		expect(() => numberForms(bad), bad).toThrow(ToolError);
});
