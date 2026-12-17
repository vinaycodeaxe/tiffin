import { describe, expect, it } from 'vitest';
import { profileColumns } from './profile';

describe('profileColumns', () => {
	it('infers types, fill rate, ranges and the most common value', () => {
		const rows = [
			{ city: 'Pune', qty: 2, paid: true, when: new Date('2025-01-02'), note: '' },
			{ city: 'Delhi', qty: 5, paid: false, when: new Date('2025-01-03'), note: null },
			{ city: 'Pune', qty: 1.5, paid: true, when: new Date('2025-01-02'), note: 'rush' },
			{ city: 'Pune', qty: '7', paid: true, when: null, note: undefined }
		];
		const [city, qty, paid, when, note] = profileColumns(
			['city', 'qty', 'paid', 'when', 'note'],
			rows
		);
		expect(city).toMatchObject({
			type: 'text',
			filled: 4,
			unique: 2,
			top: { value: 'Pune', count: 3 }
		});
		expect(qty).toMatchObject({ type: 'mixed', filled: 4, min: 1.5, max: 5 });
		expect(qty!.mean).toBeCloseTo(8.5 / 3);
		expect(paid).toMatchObject({ type: 'yes/no', unique: 2, top: { value: 'true', count: 3 } });
		expect(when).toMatchObject({ type: 'date', filled: 3, unique: 2 });
		expect(note).toMatchObject({ type: 'text', filled: 1, unique: 1 });
		expect(note!.top).toBeUndefined();
	});

	it('reports empty columns and caps distinct counting', () => {
		const rows = Array.from({ length: 10_050 }, (_, i) => ({ id: `row-${i}`, blank: null }));
		const [id, blank] = profileColumns(['id', 'blank'], rows);
		expect(id).toMatchObject({ unique: 10_000, uniqueCapped: true, type: 'text' });
		expect(blank).toMatchObject({ type: 'empty', filled: 0, unique: 0 });
		expect(id!.distribution).toEqual([]);
		expect(blank!.missing).toBe(10_050);
	});

	it('profiles original values and only flags numeric outliers on request', () => {
		const rows = [1, 2, 2, null, 2, 3, 80].map((n) => ({ n }));
		const [plain] = profileColumns(['n'], rows);
		expect(plain!.missing).toBe(1);
		expect(plain!.distribution[0]).toEqual({ value: '2', count: 3 });
		expect(plain!.outliers).toBeUndefined();
		expect(profileColumns(['n'], rows, true)[0]!.outliers).toMatchObject({ below: 0, above: 1 });
		expect(profileColumns(['n'], [...rows, { n: 'unknown' }], true)[0]!.outliers).toBeUndefined();
		expect(profileColumns(['n'], [{ n: 0 }, { n: '0' }])[0]!.distribution).toEqual([
			{ value: '0', count: 1 },
			{ value: '"0"', count: 1 }
		]);
	});
});
