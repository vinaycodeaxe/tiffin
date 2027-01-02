import { PDFDocument } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { checkedPdf, type ReviewPdf } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { throwIfAborted } from './util';

export type Unpaired = '' | 'append' | 'pairs';
type Side = 'front' | 'back';

export function duplexPlan(fronts: number, backs: number, reverse: boolean, unpaired: Unpaired) {
	const pairs = Math.min(fronts, backs);
	const extra = Math.abs(fronts - backs);
	const order: { side: Side; index: number }[] = [];
	const count = unpaired === 'append' ? Math.max(fronts, backs) : pairs;
	for (let i = 0; i < count; i++) {
		if (i < fronts) order.push({ side: 'front', index: i });
		if (i < backs) order.push({ side: 'back', index: reverse ? backs - 1 - i : i });
	}
	return { order, extra, pending: extra > 0 && !unpaired };
}

export async function interleave(front: ReviewPdf, back: ReviewPdf, reverse: boolean, unpaired: Unpaired, signal: AbortSignal) {
	const { order, pending } = duplexPlan(front.doc.getPageCount(), back.doc.getPageCount(), reverse, unpaired);
	if (pending) throw new ToolError('Choose how to handle the unpaired pages first.');
	const doc = await PDFDocument.create({ updateMetadata: false });
	async function copy(side: Side, source: ReviewPdf) {
		throwIfAborted(signal);
		await flattenSignatures(source.doc);
		// Copy each stack together to share images and fonts. Don't embed omitted sheets.
		const indices = order.filter((step) => step.side === side).map((step) => step.index);
		const pages = await doc.copyPages(source.doc, indices);
		return new Map(indices.map((index, i) => [index, pages[i]!]));
	}
	const pages = { front: await copy('front', front), back: await copy('back', back) };
	const expected = order.map(({ side, index }) => pages[side].get(index)!);
	for (const page of expected) doc.addPage(page);
	return checkedPdf(doc, expected, 'interleaved.pdf', signal);
}
