import type { ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

/** Shared shape: interactive studios with no file input that work offline. */
const studio = (): Pick<ToolMeta, 'kind' | 'accepts' | 'produces' | 'batch' | 'env' | 'offlineReady' | 'params'> => ({
	kind: 'studio',
	accepts: [],
	produces: [],
	batch: 'none',
	env: 'main',
	offlineReady: true,
	params: []
});

export const age = defineTool({
	...studio(),
	id: 'calc.age',
	version: 1,
	title: 'Age calculator',
	summary: 'Exact age in years, months and days — on any date, with exam age-limit checks.',
	category: 'calculator',
	keywords: ['age', 'date of birth', 'dob', 'birthday', 'how old', 'age as on date', 'eligibility', 'exam age limit', 'days between dates'],
	icon: 'cake',
	ui: 'calc-age',
	seo: {
		answer: 'Find your exact age in years, months and days on any date — such as the cut-off date of an exam or job form — plus total days, your next birthday and the weekday you were born.',
		steps: ['Enter your date of birth.', 'Change “Age on” to the cut-off date if a form asks for age as on a date.', 'Optionally add the minimum and maximum age to check eligibility.'],
		limits: ['If you were born on 29 February, your birthday counts as 28 February in non-leap years.'],
		faq: [
			{ q: 'How is “age as on” a date calculated?', a: 'Completed years, then completed months, then the remaining days — the method used on application forms and certificates.' },
			{ q: 'What does a 21–32 years age limit mean?', a: 'At least 21 completed years and not more than 32 completed years on the cut-off date. The calculator shows the range of birth dates that qualify.' }
		]
	}
});

export const emi = defineTool({
	...studio(),
	id: 'calc.emi',
	version: 1,
	title: 'EMI calculator',
	summary: 'Loan EMI, total interest and a full amortisation schedule — with prepayments.',
	category: 'calculator',
	keywords: ['emi', 'loan', 'home loan', 'car loan', 'personal loan', 'interest', 'amortization', 'amortisation schedule', 'prepayment', 'mortgage'],
	icon: 'landmark',
	ui: 'calc-emi',
	seo: {
		answer: 'Work out the monthly EMI for a home, car or personal loan, see how much interest you will pay, and test prepayments — with a month-by-month schedule you can export to CSV or PDF.',
		steps: ['Enter the loan amount, interest rate and tenure.', 'Add a part-payment or a monthly extra to see the interest and months saved.', 'Export the schedule as CSV or PDF, or copy a link to these numbers.'],
		limits: ['Uses the reducing-balance method most banks use; your lender’s rounding may differ by a few rupees.'],
		faq: [{ q: 'Should a prepayment reduce my EMI or my tenure?', a: 'Reducing the tenure (keeping the EMI) saves more interest. Switch between the two to compare.' }]
	}
});

export const gst = defineTool({
	...studio(),
	id: 'calc.gst',
	version: 1,
	title: 'GST calculator',
	summary: 'Add or remove GST, split CGST/SGST or IGST, and total several items.',
	category: 'calculator',
	keywords: ['gst', 'goods and services tax', 'cgst', 'sgst', 'igst', 'gst inclusive', 'reverse gst', 'tax invoice', 'india tax', '18%', 'hsn'],
	icon: 'receipt-indian-rupee',
	ui: 'calc-gst',
	seo: {
		answer: 'Add GST to a price or take it out of a GST-inclusive amount at 5%, 18%, 40%, 3% or any rate, with the CGST + SGST or IGST split and a multi-item tax summary.',
		steps: ['Enter an amount and pick the rate.', 'Choose whether the amount excludes or includes GST, and whether the supply is within your state.', 'Add more items for an invoice-style summary, then copy, print or export it.'],
		limits: ['Since 22 September 2025 the main slabs are 5%, 18% and 40%; the older 12% and 28% rates remain available for past invoices.'],
		faq: [{ q: 'When do I charge CGST + SGST and when IGST?', a: 'Within the same state or union territory, GST is split equally into CGST and SGST/UTGST. Between states (and on imports), the full amount is IGST.' }]
	}
});

export const percentage = defineTool({
	...studio(),
	id: 'calc.percentage',
	version: 1,
	title: 'Percentage calculator',
	summary: 'X% of Y, percentage change, increase/decrease by %, and reverse percentages.',
	category: 'calculator',
	keywords: ['percent', 'percentage', 'percent change', 'percentage increase', 'discount', 'marks percentage', 'reverse percentage', 'what percent'],
	icon: 'percent',
	ui: 'calc-percentage',
	seo: {
		answer: 'Answer every everyday percentage question instantly: what is X% of Y, X is what percent of Y, the percentage change between two numbers, adding or removing a percentage, and finding the original value.',
		steps: ['Pick the question you have.', 'Type the two numbers — the answer updates as you type.', 'Copy the result, or share a link with the numbers filled in.']
	}
});

export const statistics = defineTool({
	...studio(),
	id: 'calc.statistics',
	version: 1,
	title: 'Statistics calculator',
	summary: 'Mean, median, percentiles and spread for a list or table column, with optional weights.',
	category: 'calculator',
	keywords: ['average', 'weighted mean', 'standard deviation', 'variance', 'quartiles', 'descriptive statistics', 'csv stats', 'sum', 'range'],
	icon: 'gauge',
	ui: 'calc-statistics',
	accepts: ['text/plain', 'text/csv', 'text/tab-separated-values'],
	maxFiles: 1,
	temporary: true,
	seo: {
		answer: 'Calculate descriptive statistics for a list of numbers or a CSV or TSV column. Compare sample and population variance, check exclusions and add weights.',
		steps: ['Enter a number list or open a table with headings.', 'Choose a column and optional weights.', 'Review excluded entries, percentiles and both measures of spread.'],
		limits: ['Weights describe relative importance, not repeat counts. Sample variance needs at least two included values.']
	}
});

export const billSplitter = defineTool({
	...studio(),
	id: 'calc.bill-splitter',
	version: 1,
	title: 'Bill splitter',
	summary: 'Divide a bill, tax and tip equally or by custom shares, down to the last cent or yen.',
	category: 'calculator',
	keywords: ['split bill', 'split check', 'restaurant bill', 'tip calculator', 'share expenses', 'split money', 'dinner'],
	icon: 'scale',
	ui: 'calc-bill',
	maxFiles: 0,
	temporary: true,
	seo: {
		answer: 'Split a bill between 2 and 30 people. Each share includes tax and tip, and the rounded amounts add up to the original total in your currency.',
		steps: ['Choose a currency and enter the subtotal, tax and tip amounts.', 'Choose the number of people and equal or custom shares.', 'Check the breakdown and total for each person.']
	}
});

export const sip = defineTool({
	...studio(),
	id: 'calc.sip',
	version: 1,
	title: 'SIP calculator',
	summary: 'SIP, step-up SIP and lump-sum returns with a year-by-year growth chart.',
	category: 'calculator',
	keywords: ['sip', 'mutual fund', 'step up sip', 'lumpsum', 'lump sum', 'returns', 'investment', 'compound interest', 'future value', 'wealth'],
	icon: 'trending-up',
	ui: 'calc-sip',
	seo: {
		answer: 'Estimate what a monthly SIP, a yearly step-up SIP or a one-time lump sum could grow to, with the amount invested, estimated returns and an accessible year-by-year chart.',
		steps: ['Choose SIP, step-up SIP or lump sum.', 'Enter the amount, expected yearly return and period.', 'Read the projection and the year-by-year table; optionally adjust for inflation.'],
		limits: ['Returns are assumed constant; real market returns vary and are not guaranteed.']
	}
});

export const units = defineTool({
	...studio(),
	id: 'calc.units',
	version: 1,
	title: 'Unit converter',
	summary: 'Length, weight, area, temperature, data and more — plus lakh/crore ↔ million.',
	category: 'calculator',
	keywords: ['unit converter', 'convert', 'volume', 'speed', 'bytes', 'data size', 'cm to inch', 'kg to lb', 'celsius to fahrenheit', 'acre', 'gaj', 'tola', 'mb to gb', 'lakh', 'crore', 'million', 'number in words'],
	icon: 'ruler',
	ui: 'calc-units',
	seo: {
		answer: 'Convert length, weight, temperature, area, volume, speed, data size, time, energy and pressure — including tola, gaj, guntha and cent — and switch numbers between lakh/crore and million/billion, in words too.',
		steps: ['Pick a kind of unit.', 'Type a value and choose the units — every other unit is listed too.', 'Use “Numbers” for lakh/crore conversions and amounts in words.']
	}
});
