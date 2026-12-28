import type { ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

const calculator = {
	version: 1,
	category: 'calculator',
	kind: 'studio',
	temporary: true,
	accepts: [],
	produces: [],
	maxFiles: 0,
	batch: 'none',
	env: 'main',
	offlineReady: true,
	params: []
} satisfies Partial<ToolMeta>;

export const shopping = defineTool({
	...calculator,
	id: 'calc.shopping',
	title: 'Shopping comparison',
	summary: 'Compare pack sizes by unit price after two successive discounts.',
	keywords: ['unit price', 'price per kg', 'price per litre', 'grocery', 'best deal', 'stacked discounts', 'compare prices'],
	icon: 'shopping-basket',
	ui: 'shopping',
	seo: {
		title: 'Unit price calculator — compare pack sizes and deals',
		answer: 'Compare the cost per kilogram, litre, metre or item after discounts, including ties between different pack sizes.',
		steps: ['Enter the total quantity and price for each pack.', 'Apply the first discount, then the extra percentage off the lower price.', 'Check the amount to pay and the lowest unit price.'],
		limits: ['Compare up to eight packs of the same kind. Weight and volume cannot be converted into each other.']
	}
});

export const pricing = defineTool({
	...calculator,
	id: 'calc.pricing',
	title: 'Pricing calculator',
	summary: 'Find profit, margin and markup, or work back to a selling price or cost.',
	keywords: ['profit margin', 'markup', 'mark up', 'cost price', 'selling price', 'gross margin', 'target profit'],
	icon: 'tag',
	ui: 'pricing',
	mode: 'pricing',
	seo: {
		title: 'Profit margin calculator — markup and selling price',
		answer: 'See what a sale earns after cost, or find the minimum selling price or maximum unit cost for a target percentage.',
		steps: ['Choose the figure to find.', 'Enter known amounts and, if needed, a target margin or markup.', 'Check the profit and both percentages after rounding.'],
		limits: ['Profit margin uses the selling price. Markup uses cost. A percentage with a zero denominator is undefined.']
	}
});

export const breakEven = defineTool({
	...calculator,
	id: 'calc.break-even',
	title: 'Break-even planner',
	summary: 'Find the whole units needed to cover fixed and variable costs.',
	keywords: ['breakeven', 'break even', 'contribution margin', 'sales target', 'fixed cost', 'profit volume'],
	icon: 'scale',
	ui: 'pricing',
	mode: 'break-even',
	seo: {
		title: 'Break-even calculator — units, revenue and profit',
		answer: 'Work out when sales will cover your costs, the corresponding revenue and the profit or loss at a planned volume.',
		steps: ['Enter fixed costs for one period.', 'Enter the selling price and variable cost of one unit.', 'Compare the first profitable or cost-covering volume with planned sales.']
	}
});

export const pay = defineTool({
	...calculator,
	id: 'calc.pay',
	title: 'Pay and commission calculator',
	summary: 'Convert gross pay between hours and pay periods, with optional sales commission.',
	keywords: ['salary', 'hourly wage', 'annual pay', 'monthly salary', 'gross income', 'commission', 'sales incentive'],
	icon: 'banknote',
	ui: 'earnings',
	mode: 'pay',
	seo: {
		title: 'Hourly to annual salary calculator — with commission',
		answer: 'Convert salary or hourly wages into gross earnings and compare period averages with a flat or percentage commission.',
		steps: ['Enter a base amount and pay period.', 'Set your paid hours and weeks, then choose how commission works.', 'Check annual earnings and the breakdown per paid period.'],
		limits: ['Gross estimates only. No tax, benefit or payroll rules are assumed.']
	}
});

export const freelance = defineTool({
	...calculator,
	id: 'calc.freelance',
	title: 'Freelance rate planner',
	summary: 'Turn an income goal, overhead and billable hours into an hourly rate.',
	keywords: ['freelancer', 'consulting rate', 'hourly rate', 'contract rate', 'billable hours', 'self employed'],
	icon: 'briefcase',
	ui: 'earnings',
	mode: 'freelance',
	seo: {
		title: 'Freelance rate calculator — your hourly rate from costs',
		answer: 'Plan an hourly fee that covers annual expenses, recurring costs and your target pre-tax income, excluding unpaid admin time.',
		steps: ['Set your income target and costs.', 'Enter working weeks, hours and non-billable time.', 'Check the minimum hourly rate and required billing.']
	}
});

export const campaign = defineTool({
	...calculator,
	id: 'calc.campaign',
	title: 'Campaign metrics',
	summary: 'Measure ad costs, acquisition and return from your own totals. No tracking.',
	keywords: ['advertising', 'marketing', 'CPC', 'CPM', 'CPA', 'CAC', 'CTR', 'ROAS', 'campaign ROI', 'conversion rate'],
	icon: 'megaphone',
	ui: 'sales',
	mode: 'campaign',
	seo: {
		title: 'CPM, CPC, CPA and ROAS calculator for ad campaigns',
		answer: 'Calculate click, impression, conversion and customer acquisition costs alongside return on ad spend and total campaign cost.',
		steps: ['Enter ad spend, other costs and attributable revenue.', 'Add counts from the same period. Leave unknown totals blank.', 'Review each ratio and any missing or zero divisors.'],
		limits: ['Manual totals only. No account connection, tracking pixel or attribution model.']
	}
});

export const revenue = defineTool({
	...calculator,
	id: 'calc.revenue',
	title: 'Revenue projection',
	summary: 'Compare monthly sales, growth and cumulative revenue across scenarios.',
	keywords: ['sales forecast', 'volume growth', 'revenue scenarios', 'business plan', 'monthly sales'],
	icon: 'chart-column-increasing',
	ui: 'sales',
	mode: 'revenue',
	produces: ['text/csv'],
	seo: {
		title: 'Sales forecast calculator — compare growth scenarios',
		answer: 'Compare two to four sales scenarios over up to 60 months. Each uses its own starting units, monthly growth and price.',
		steps: ['Choose a period and enter starting sales for each scenario.', 'Adjust prices and growth, including declines.', 'Compare gross sales and download the monthly breakdown as CSV.']
	}
});

export const returns = defineTool({
	...calculator,
	id: 'calc.returns',
	title: 'Investment return comparison',
	summary: 'Compare simple and compound interest, ROI and annualised change with deposits.',
	keywords: ['compound interest calculator', 'simple interest calculator', 'simple interest', 'compound interest', 'CAGR', 'ROI', 'roi calculator', 'annualized return', 'annualised growth', 'investment comparison'],
	icon: 'trending-up',
	ui: 'finance',
	mode: 'returns',
	produces: ['text/csv'],
	seo: {
		title: 'Compound interest calculator — also simple interest, ROI',
		answer: 'Compare simple interest with reinvested interest on the same deposits, or measure a gain or loss using an actual ending value.',
		steps: ['Enter starting capital, period and rate per period.', 'Set the length and deposit timing. Add an observed final value if known.', 'Compare returns and download the schedule.'],
		limits: ['User assumptions only, not a forecast. The annualised rate accounts for the timing of contributions.']
	}
});

export const savings = defineTool({
	...calculator,
	id: 'calc.savings',
	title: 'Savings goal planner',
	summary: 'Find the deposit required to reach a goal or how long it could take.',
	keywords: ['savings target', 'save money', 'monthly contribution', 'time to goal', 'sinking fund'],
	icon: 'piggy-bank',
	ui: 'finance',
	mode: 'savings',
	produces: ['text/csv'],
	seo: {
		title: 'Savings goal calculator — how much to save each month',
		answer: 'Solve for regular savings or the first closing balance that reaches your target, with deposits before or after interest.',
		steps: ['Set a goal and current balance.', 'Choose deposit timing, rate per period and either a deadline or deposit.', 'Check the result and save a CSV schedule.'],
		limits: ['Assumes a constant rate for up to 60 years. Required deposits round up to the next available currency unit.']
	}
});

export const deposits = defineTool({
	...calculator,
	id: 'calc.deposits',
	title: 'FD and RD calculator',
	summary: 'Maturity amount, interest and dates for fixed and recurring deposits, with a schedule.',
	keywords: ['fd calculator', 'rd calculator', 'fixed deposit', 'recurring deposit', 'term deposit', 'fd interest', 'maturity amount', 'monthly interest payout', 'quarterly compounding', 'bank deposit'],
	icon: 'vault',
	ui: 'deposits',
	produces: ['text/csv'],
	seo: {
		title: 'FD and RD calculator — maturity amount and interest',
		answer: 'See what a fixed or recurring deposit pays. Choose how often interest compounds or is paid out, and get the maturity amount, maturity date, interest earned and a schedule.',
		steps: ['Choose a fixed deposit or a recurring deposit.', 'Enter the amount, your bank’s yearly rate, the period and the start date.', 'Check the maturity amount and the method used, then save the schedule as CSV.'],
		limits: ['Enter the rate your bank offers you. No rates are looked up.', 'Tax is not included. Banks may round each period or pay to the nearest rupee, so check your deposit receipt.', 'Late instalments and closing early are not covered.']
	}
});

export const gratuity = defineTool({
	...calculator,
	id: 'calc.gratuity',
	title: 'Gratuity calculator',
	summary: 'Gratuity for employees in India, with the wages and years that count explained.',
	keywords: ['gratuity', 'gratuity calculation', 'gratuity formula', '15/26', 'payment of gratuity act', 'code on social security', 'labour code', 'new labour law', 'fixed term contract', 'full and final settlement', 'retirement benefit', 'resignation', 'ग्रेच्युटी', 'उपदान'],
	icon: 'hand-coins',
	ui: 'gratuity',
	seo: {
		title: 'Gratuity calculator for India — new labour code rules',
		answer: 'Enter the last month’s pay and the dates of the job to see the gratuity due in India. It follows the Code on Social Security, in force since 21 November 2025, and shows which wages and years count, the formula and the limit.',
		steps: ['Enter the pay for the last month, starting with basic pay and dearness allowance.', 'Choose the kind of job and its start and end dates.', 'Check the amount, how it’s worked out and where the rules aren’t clear.'],
		limits: [
			'An estimate, not legal advice. The tool shows when its rules were last checked, with links to the official texts.',
			'For people paid by the month, with no break in service. Seasonal work and piece rates have other rules.',
			'For jobs that ended on or after 21 November 2025. The Payment of Gratuity Act, 1972 covers earlier ones.',
			'Not for apprentices, or for government posts with gratuity rules of their own.'
		],
		faq: [
			{ q: 'Who gets gratuity in India?', a: 'Employees of factories, mines, oilfields, plantations, ports and railway companies, and of shops and other establishments that had 10 or more employees on any day of the last 12 months. It usually takes five years of service.' },
			{ q: 'How is gratuity calculated?', a: 'The last month’s wages ÷ 26 × 15 × the years of service. More than six months of the last year count as a whole year. The law’s limit is ₹20 lakh, but a contract can give more.' },
			{ q: 'What changed with the new labour codes?', a: 'Before, only basic pay and dearness allowance counted. Now at least half of all pay counts, and people on fixed-term contracts qualify after one year instead of five.' }
		]
	}
});

export const purchasingPower = defineTool({
	...calculator,
	id: 'calc.purchasing-power',
	title: 'Purchasing power calculator',
	summary: 'Compare costs between dates using your own inflation or deflation rate.',
	keywords: ['inflation calculator', 'cost of living', 'deflation', 'real value', 'purchasing power'],
	icon: 'coins',
	ui: 'finance',
	mode: 'purchasing-power',
	seo: {
		title: 'Inflation calculator — use your own yearly rate',
		answer: 'Estimate an equivalent cost on a later or earlier date and see the purchasing power of the original sum.',
		steps: ['Enter the cost and its date.', 'Choose another date and enter an annual inflation rate.', 'Compare the change in cost and the value of unchanged cash.'],
		limits: ['Uses your constant rate, not a historical price index or external data.']
	}
});

const documentStudio = {
	...calculator,
	category: 'utility',
	ui: 'orders',
	produces: ['application/pdf']
} satisfies Partial<ToolMeta>;

export const packing = defineTool({
	...documentStudio,
	id: 'utility.packing-list',
	title: 'Packing list',
	summary: 'Prepare a printable shipment checklist with quantities and parcel numbers.',
	keywords: ['packing slip', 'packing checklist', 'dispatch', 'delivery note', 'shipping list', 'shipment'],
	icon: 'package',
	mode: 'packing',
	seo: {
		title: 'Packing list maker — print or save a packing slip PDF',
		answer: 'Prepare a price-free checklist of what goes in each shipment, with the sender, destination, quantities and packing progress.',
		steps: ['Enter a shipment reference, sender and recipient.', 'Add items with quantities and parcel numbers.', 'Check off items or print blank boxes. Save the PDF before leaving.']
	}
});

export const rentReceipt = defineTool({
	...documentStudio,
	id: 'utility.rent-receipt',
	title: 'Rent receipt maker',
	summary: 'A receipt for each month’s rent in one PDF, with the amount in words and space to sign.',
	keywords: ['rent receipt generator', 'house rent receipt', 'hra rent receipt', 'monthly rent receipt', 'landlord receipt', 'tenant receipt', 'rent slip', 'revenue stamp'],
	icon: 'house',
	ui: 'rent-receipt',
	seo: {
		title: 'Rent receipt generator — monthly receipts in one PDF',
		answer: 'Make a rent receipt for each month in a range as one PDF, three to a page. Each has the amount in words, how it was paid and space for the landlord’s signature.',
		steps: ['Enter the tenant, landlord, address and monthly rent.', 'Choose the first and last month, the day rent was paid and how.', 'Check the receipts, download the PDF and ask the landlord to sign each one.'],
		limits: ['Make receipts only for rent that was actually paid. This is not tax advice.', 'Up to 36 months with the same rent. For a different rent, make a second PDF.', 'Your details aren’t saved. Download the PDF before you leave.']
	}
});

export const purchase = defineTool({
	...documentStudio,
	id: 'utility.purchase-order',
	title: 'Purchase order',
	summary: 'Request goods from a supplier with line totals, delivery details and terms.',
	keywords: ['PO', 'purchase request', 'purchase order maker', 'procurement', 'supplier order', 'order form'],
	icon: 'shopping-cart',
	mode: 'purchase',
	seo: {
		title: 'Purchase order maker — fill in and save a PDF',
		answer: 'Make a purchase request with its own order number, buyer and supplier details, itemised prices and delivery requirements.',
		steps: ['Enter the order number, parties and requested delivery.', 'Add quantities and unit prices, then freight, tax and terms.', 'Review the total and print or download a PDF. You send it to the supplier yourself.'],
		limits: ['This does not place an order, send a message or save a draft.']
	}
});
