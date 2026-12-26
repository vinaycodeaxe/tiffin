import { uiLabel } from '@tiffin/core';
export type Verdict = 'pass' | 'fail' | 'review';

/** Notices often say KB without defining it. Compare the entire interval under each convention. */
export function checkKB(bytes: number, min = 0, max = Infinity): Verdict {
	return checkSize(bytes, { min, max });
}

export function checkSize(bytes: number, { min, max, unit }: SizeTarget): Verdict {
	const fits = (base: number) => {
		const size = unit === 'MB' ? base * base : base;
		return bytes >= min * size && bytes <= max * size;
	};
	const decimal = fits(1000);
	return decimal !== fits(1024) ? 'review' : decimal ? 'pass' : 'fail';
}

export const kbReview = uiLabel('Review manually: this depends on whether the form counts 1 KB as 1,000 or 1,024 bytes.');

export interface SizeTarget {
	min: number;
	max: number;
	/** KB unless it says otherwise. */
	unit?: 'MB';
}

export function sizeTarget(tool: string, params: Record<string, unknown>): SizeTarget | undefined {
	if (tool === 'image.compress' && params.mode === 'target') return { min: Number(params.minKB) || 0, max: Number(params.targetKB) };
	if (tool === 'image.increase') return { min: Number(params.minKB), max: Number(params.maxKB) };
	if (tool === 'pdf.compress' && params.mode === 'target-kb') return { min: 0, max: Number(params.targetKB) };
	if (tool === 'pdf.compress' && params.mode === 'target') return { min: 0, max: Number(params.targetMB), unit: 'MB' };
	if (tool === 'pdf.split' && params.mode === 'size') return { min: 0, max: Math.round(Number(params.maxMB) * 1000) };
	if (tool === 'image.signature') {
		if (params.output === 'form') return { min: 10, max: 20 };
		if (params.output === 'custom-form') return { min: Number(params.minKB), max: Number(params.maxKB) };
		if (params.output === 'three-form') return { min: Number(params.threeMinKB), max: Number(params.threeMaxKB) };
	}
}

/** A compressor can return its best attempt even when it missed the requested size. */
export function meetsSizeTarget(tool: string, params: Record<string, unknown>, bytes: number): boolean {
	if (tool === 'image.passport' && Number(params.maxKb) > 0) return bytes <= Number(params.maxKb) * 1000;
	const target = sizeTarget(tool, params);
	return !target || checkSize(bytes, target) === 'pass';
}
