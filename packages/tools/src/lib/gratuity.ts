/**
 * Gratuity in India for people paid by the month whose job ended on or after 21 November 2025. On that day chapter V of
 * the Code on Social Security, 2020 replaced the Payment of Gratuity Act, 1972 (S.O. 5319(E)). Read on 26 December 2026:
 *
 * - Service: five years without a break, three for working journalists, none after death or disablement (s. 53(1)). One
 *   year under the contract for a fixed term: rule 33(1)(a) of the Social Security (Central) Rules, 2026, and
 *   s. 2(o) of the Industrial Relations Code, 2020 for workers in every State.
 * - Amount: 15 days' wages for each year, and for a last part of a year "in excess of six months" (s. 53(2)). A day is
 *   the last month's wages divided by 26 (Explanation 3). "Pro rata" for a fixed term and after a death (same section,
 *   and the ministry's answer 71), without saying whether that replaces the six months.
 * - Limit: set by the Central Government (s. 53(3)). ₹20 lakh, from the 1972 Act (s. 164(2)(a)), confirmed in the
 *   Ministry of Labour's answers of 25 October 2026 (71 and 129). A contract or award can give more (s. 53(5)).
 * - Wages: s. 2(88). The ministry says they count for the whole service, also before the Code (102 and 106).
 * - Tax: s. 19(1) of the Income-tax Act, 2025 leaves free what the 1972 Act gives, up to its limit (entry 5). By s. 8(1)
 *   of the General Clauses Act, 1897 that now means the Code. Any other gratuity has less room (entry 6), and there
 *   s. 19(2)(a) takes off what was free in earlier years.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { checkedTotal, divide, units } from './amounts';
import { addDays, addMonths, age, compareDates, dayNumber, parseISODate, toISODate, type YMD } from './dates';

/** The first day of the new rules. */
export const GRATUITY_FROM = '2025-11-21';
export const GRATUITY_CHECKED = '2026-12-26';
export const GRATUITY_LIMIT = '2000000';
/** In paise. S.O. 1213(E) of 8 March 2019, which s. 536(2)(j) of the Income-tax Act, 2025 keeps. */
const TAX_FREE = 200_000_000;

/** Where each rule is, under its official English name. */
export const GRATUITY_SOURCES: { name: string; url: string }[] = [
	{ name: 'Code on Social Security, 2020: sections 2(88), 53 and 54', url: 'https://egazette.gov.in/WriteReadData/2020/222111.pdf' },
	{ name: 'In force from 21 November 2025: S.O. 5319(E)', url: 'https://egazette.gov.in/WriteReadData/2025/267882.pdf' },
	{ name: 'Social Security (Central) Rules, 2026: rule 33', url: 'https://egazette.gov.in/WriteReadData/2026/272366.pdf' },
	{ name: 'Ministry of Labour and Employment: FAQs of 25 October 2026', url: 'https://www.labour.gov.in/static/uploads/2026/11/da640b1558a315e81e22ce5ac12f463f.pdf' },
	{ name: 'Income-tax Act, 2025: section 19', url: 'https://egazette.gov.in/WriteReadData/2025/265620.pdf' },
	{ name: 'Tax-free limit of ₹20 lakh: S.O. 1213(E), 8 March 2019', url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=1567791' }
];

export type Job = 'regular' | 'fixed' | 'journalist';
const SERVICE: Record<Job, number> = { regular: 5, fixed: 1, journalist: 3 };

export interface GratuityInput {
	/** Each for the last month, as typed. All but the first may be empty. */
	basic: string;
	/** What the Code leaves out by name: house rent, travel, overtime, commission, bonus by law. */
	listed: string;
	/** The employer's share of provident fund and pension, which it names too. */
	fund: string;
	/** Allowances it doesn't name, such as a special allowance. */
	other: string;
	job: Job;
	/** It ended by death or disablement. */
	died: boolean;
	start: string;
	/** The last day worked. */
	end: string;
	/** Empty when there is none. */
	limit: string;
}

export interface Service {
	years: number;
	months: number;
	days: number;
}

/** Amounts are in paise. */
export interface Gratuity {
	/** All pay for the last month. */
	pay: number;
	/** The part of it that counts, read as the ministry's example (its answer 9) does. */
	wages: number;
	/** Half of all pay counts, because basic pay and dearness allowance are less. */
	half: boolean;
	service: Service;
	/** Years of service it takes. */
	needed: number;
	/** The last day with which there is enough service, when there isn't yet. */
	from: string | null;
	/** Years that are paid for, with what happened to the last part of one. */
	years: number;
	part: 'none' | 'counts' | 'dropped';
	/** Before the limit, and after it. */
	full: number;
	amount: number;
	/** What is over the tax-free limit. */
	taxed: number;
	/** The day it has to be paid by. */
	due: string;
	/** If allowances that the Code doesn't name count in full, as its text has it. Like the next two, only when it differs. */
	named: number | null;
	/** If a last year with at least 240 days of work counts as a whole one (s. 54(B)). */
	deemed: number | null;
	/** For a fixed term and after a death the Code says "pro rata". By the exact time worked, that would be this. */
	prorata: number | null;
	/** What is free of tax if this is "any other gratuity" in the Income-tax Act, when that is less. */
	other: number | null;
}

const amountOf = (text: string, label: UiMessage) => units(text.trim() ? text.replace(/[₹,\s]/g, '') : '0', 2, label);

function dateOf(text: string, message: string): YMD {
	const date = parseISODate(text);
	if (!date || date.y < 1950 || date.y > 2100) throw new ToolError(message);
	return date;
}

export function gratuity(input: GratuityInput): Gratuity {
	const basic = amountOf(input.basic, uiLabel('Basic pay and dearness allowance'));
	const listed = amountOf(input.listed, uiLabel('House rent and travel allowances')) + amountOf(input.fund, uiLabel('Employer’s PF and pension share'));
	const other = amountOf(input.other, uiLabel('Other allowances'));
	const limit = input.limit.trim() ? amountOf(input.limit, uiLabel('Limit on gratuity')) : Infinity;
	if (!basic) throw new ToolError('Enter the basic pay for the last month.');
	const start = dateOf(input.start, 'Choose a start date.');
	const last = dateOf(input.end, 'Choose an end date.');
	if (compareDates(last, start) < 0) throw new ToolError('The end date must be on or after the start date.');
	if (input.end < GRATUITY_FROM) throw new ToolError('These are the rules for jobs that ended on or after 21 November 2025. Before that, the Payment of Gratuity Act, 1972 applied.');

	// Payments besides wages count for what is over half of all pay. In other words, at least half of all pay is wages.
	const pay = checkedTotal(basic + listed + other);
	const half = Math.ceil(pay / 2);
	const wages = Math.max(basic, half);
	const more = Math.max(basic + other, half);

	// The last day counts too, so five years from 1 April end on 31 March.
	const after = addDays(last, 1);
	const { years: whole, months, days } = age(start, after)!;
	// Always from the first day: from 29 February, half a year after 28 February would be a day short.
	const anniversary = addMonths(start, whole * 12);
	const over = compareDates(after, addMonths(start, whole * 12 + 6)) > 0;
	const rounded = whole + (over ? 1 : 0);
	const part = !months && !days ? 'none' : over ? 'counts' : 'dropped';

	const needed = input.died ? 0 : SERVICE[input.job];
	const enough = whole >= needed;
	/** 15 of 26 days of these wages for each year, which can be counted in days. */
	const pays = (monthly: number, years: number, days = 1) => divide(BigInt(monthly) * 15n * BigInt(years), 26n * BigInt(days));
	const years = enough ? rounded : 0;
	const full = pays(wages, years);
	const amount = Math.min(full, limit);
	const instead = (other: number) => (Math.min(other, limit) === amount ? null : Math.min(other, limit));
	const free = Math.min(amount, TAX_FREE);
	// Half a month's basic pay and dearness allowance for each completed year.
	const freeOther = Math.min(free, divide(BigInt(basic) * BigInt(whole), 2n));

	const inYear = dayNumber(after) - dayNumber(anniversary);
	const yearLength = dayNumber(addMonths(start, whole * 12 + 12)) - dayNumber(anniversary);
	return {
		pay,
		wages,
		half: half > basic,
		service: { years: whole, months, days },
		needed,
		from: enough ? null : toISODate(addDays(addMonths(start, needed * 12), -1)),
		years,
		part,
		full,
		amount,
		taxed: amount - free,
		due: toISODate(addDays(last, 30)),
		named: instead(pays(more, years)),
		deemed: !enough && needed > 1 && whole === needed - 1 && inYear >= 240 ? instead(pays(wages, needed)) : null,
		prorata: enough && (input.died || input.job === 'fixed') ? instead(pays(wages, whole * yearLength + inYear, yearLength)) : null,
		other: freeOther < free ? freeOther : null
	};
}

/** Why the last part of a year counts or doesn't. */
export const roundingReason = (part: Gratuity['part'], time: string): UiMessage =>
	part === 'counts'
		? phrase('The last {time} count as a whole year, because they’re more than six months.', { time })
		: phrase('The last {time} don’t count, because they’re not more than six months.', { time });
