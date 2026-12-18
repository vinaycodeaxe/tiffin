import { ToolError, uiLabel } from '@tiffin/core';
import { basisPoints, checkedTotal, divide, requireCurrency, units, whole } from './amounts';

export const PAY_PERIODS = ['Hour', 'Week', uiLabel('Fortnight'), 'Month', 'Year'] as const;

export interface PayInput {
	base: string;
	period: typeof PAY_PERIODS[number];
	hours: string;
	weeks: string;
	commission: 'none' | 'sales' | 'above' | 'flat';
	sales: string;
	threshold: string;
	rate: string;
	count: string;
	fee: string;
}

function workYear(hours: string, weeks: string) {
	const hundredths = units(hours, 2, uiLabel('Hours per week'));
	if (!hundredths || hundredths > 16800) throw new ToolError('Enter more than 0 and at most 168 hours a week.');
	return { hundredths, weeks: whole(weeks, uiLabel('Weeks per year'), 1, 52) };
}

export function grossPay(code: string, input: PayInput) {
	const { decimals } = requireCurrency(code);
	const base = units(input.base, decimals, 'Base pay');
	const { hundredths, weeks } = workYear(input.hours, input.weeks);
	// All divisors are in hundredths of a period, so half a fortnight or a part hour is exact.
	const periods = { Hour: hundredths * weeks, Week: weeks * 100, Fortnight: weeks * 50, Month: 1200, Year: 100 };
	const salary = divide(BigInt(base) * BigInt(periods[input.period]), 100n);
	let commission = 0;
	if (input.commission === 'flat') {
		const count = whole(input.count, 'Annual sales count', 0, 9999999999);
		commission = checkedTotal(count * units(input.fee, decimals, 'Commission per sale'));
	} else if (input.commission !== 'none') {
		const sales = units(input.sales, decimals, uiLabel('Annual sales'));
		const threshold = input.commission === 'above' ? units(input.threshold, decimals, 'Annual threshold') : 0;
		commission = divide(BigInt(Math.max(0, sales - threshold)) * BigInt(basisPoints(input.rate, 'Commission')), 10000n);
	}
	const gross = checkedTotal(salary + commission);
	const rows = PAY_PERIODS.map((period) => {
		const average = (n: number) => divide(BigInt(n) * 100n, BigInt(periods[period]));
		return { period, salary: average(salary), commission: average(commission), gross: average(gross) };
	});
	return { salary, commission, gross, rows, hours: periods.Hour / 100 };
}

export interface FreelanceInput {
	income: string;
	expenses: string;
	overhead: string;
	hours: string;
	weeks: string;
	nonBillable: string;
}

export function freelanceRate(code: string, input: FreelanceInput) {
	const { decimals } = requireCurrency(code);
	const income = units(input.income, decimals, uiLabel('Annual income target'));
	const costs = units(input.expenses, decimals, 'Other annual expenses') + 12 * units(input.overhead, decimals, 'Monthly overhead');
	const { hundredths, weeks } = workYear(input.hours, input.weeks);
	const billable = hundredths - units(input.nonBillable, 2, uiLabel('Non-billable hours'));
	if (billable <= 0) throw new ToolError('Leave some billable hours. Non-billable hours must be less than total hours per week.');
	const revenue = income + costs;
	const hourly = divide(BigInt(revenue) * 100n, BigInt(billable * weeks), 'up');
	return {
		hourly, revenue, costs, hours: billable * weeks / 100,
		weekly: divide(BigInt(revenue), BigInt(weeks)),
		monthly: divide(BigInt(revenue), 12n),
		afterCosts: divide(BigInt(hourly) * BigInt(billable * weeks), 100n) - costs
	};
}
