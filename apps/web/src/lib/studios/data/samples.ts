/** Small made-up tables for "Try an example". Each shows what its tool is for. */
import type { TFile } from '@tiffin/core';
import { makeFile } from '@tiffin/tools/lib/util';

const csv = (name: string, rows: string[]): TFile =>
	makeFile(name, 'text/csv', rows.join('\n') + '\n');

/** The same orders, kept differently each month. */
export const mergeSamples = (): TFile[] => [
	csv('january.csv', [
		'Order ID,Date,City,Phone,Amount',
		'00017,2026-01-04,Pune,+91 98765 43210,1250.00',
		'00018,2026-01-09,Nashik,+91 98220 11223,480.50',
		'00019,2026-01-21,Mumbai,+91 99300 45678,2199.00'
	]),
	csv('february.csv', [
		'order_id,amount,date,Town,Discount',
		'00020,760.00,2026-02-02,Pune,10%',
		'00021,1420.00,2026-02-11,Nagpur,',
		'00022,95.00,2026-02-27,Mumbai,5%'
	])
];

/** Two versions of a stock list, in a different order. */
export const compareSamples = (): TFile[] => [
	csv('stock-monday.csv', [
		'SKU,Item,Price,In stock',
		'0041,Steel tiffin (3 tier),899,24',
		'0042,Lunch bag,349,60',
		'0043,Water bottle,275,112',
		'0044,Spoon set,120,0',
		'0045,Napkins (pack of 6),199,35'
	]),
	csv('stock-friday.csv', [
		'SKU,Item,Price,In stock',
		'0045,Napkins (pack of 6),199,35',
		'0041,Steel tiffin (3 tier),949,18',
		'0043,Water bottle,275.00,97',
		'0042,Lunch bag,349,60',
		'0046,Bento box,650,40'
	])
];

/** One list that three offices each need a part of. */
export const splitSample = (): TFile =>
	csv('visits.csv', [
		'Visit,Date,City,Officer',
		'0101,2026-03-02,Pune,Asha',
		'0102,2026-03-02,Delhi,Imran',
		'0103,2026-03-03,Chennai,Meena',
		'0104,2026-03-03,Pune,Asha',
		'0105,2026-03-04,Delhi,Imran',
		'0106,2026-03-05,Pune,Ravi',
		'0107,2026-03-05,Chennai,Meena'
	]);
