export type Verdict = 'pass' | 'fail' | 'review';

/** Notices often say KB without defining it. Compare the entire interval under each convention. */
export function checkKB(bytes: number, min = 0, max = Infinity): Verdict {
	const fits = (unit: number) => bytes >= min * unit && bytes <= max * unit;
	const decimal = fits(1000);
	return decimal !== fits(1024) ? 'review' : decimal ? 'pass' : 'fail';
}

export const kbReview = 'Review manually: this depends on whether the form counts 1 KB as 1,000 or 1,024 bytes.';

export interface SizeTarget {
	min: number;
	max: number;
}

export function sizeTarget(tool: string, params: Record<string, unknown>): SizeTarget | undefined {
	if (tool === 'pdf.compress' && params.mode === 'target-kb') return { min: 0, max: Number(params.targetKB) };
	if (tool === 'image.signature') {
		if (params.output === 'form') return { min: 10, max: 20 };
		if (params.output === 'custom-form') return { min: Number(params.minKB), max: Number(params.maxKB) };
	}
}
