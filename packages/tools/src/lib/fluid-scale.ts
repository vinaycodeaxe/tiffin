export interface ScaleSettings {
	minWidth: number;
	maxWidth: number;
	minType: number;
	maxType: number;
	minSpace: number;
	maxSpace: number;
	ratio: number;
	columns: number;
}

const rounded = (value: number) => Number(value.toFixed(6));

/** The 16 px reference is for design input only. Do not override the reader's root size. */
export function fluidToken(min: number, max: number, settings: ScaleSettings, viewport: number) {
	const { minWidth, maxWidth } = settings;
	const slope = (max - min) / (maxWidth - minWidth);
	const start = min - slope * minWidth;
	const pixels = Math.min(max, Math.max(min, start + slope * viewport));
	const css = min === max ? `${rounded(min/16)}rem`
		: `clamp(${rounded(min/16)}rem, calc(${rounded(start/16)}rem + ${rounded(slope * 100)}vw), ${rounded(max/16)}rem)`;
	return { pixels, css };
}

export function fluidScale(settings: ScaleSettings, viewport: number) {
	const { minWidth, maxWidth, minType, maxType, minSpace, maxSpace, ratio, columns } = settings;
	if (![minWidth, maxWidth].every(Number.isInteger) || !(minWidth >= 240 && minWidth < maxWidth && maxWidth <= 7680))
		return { error: 'Use whole viewport widths from 240 to 7,680 px. The maximum must exceed the minimum.' } as const;
	if (!(minType >= 16 && maxType >= minType && maxType <= Math.min(48, minType * 2) && minType * maxWidth > maxType * minWidth))
		return { error: 'Use 16–48 px for body text, increasing to at most double. Widen the viewport range to keep a positive rem contribution.' } as const;
	if (!(minSpace >= 1 && minSpace <= maxSpace && maxSpace <= 32 && ratio >= 1.05 && ratio <= 1.5))
		return { error: 'Use increasing spacing from 1 to 32 px and a type ratio from 1.05 to 1.5.' } as const;
	if (!Number.isInteger(columns) || columns < 1 || columns > 24 ||
		Math.min(minWidth - minSpace*(6+2*columns),maxWidth - maxSpace*(6+2*columns)) < columns)
		return { error: 'Choose 1–24 columns. Reduce spacing or column count to leave room for the grid.' } as const;
	const type = ['body','h3','h2','h1'].map((name,i) => ({
		token:`--type-${name}`, ...fluidToken(minType * ratio**i,maxType * ratio**i,settings,viewport)
	}));
	const spacing = [1,2,3,4,6,8].map(n => ({
		token:`--space-${n}`, ...fluidToken(minSpace*n,maxSpace*n,settings,viewport)
	}));
	const vars = [...type,...spacing].map(t => `  ${t.token}: ${t.css};`);
	const css = [
		':root {', ...vars, `  --grid-columns: ${columns};`, '}', '',
		'.body-copy { font-size: var(--type-body); line-height: 1.5; }',
		...['h1','h2','h3'].map(name => `.${name} { font-size: var(--type-${name}); line-height: 1.2; }`),
		'', '.layout-grid {', '  display: grid;',
		'  grid-template-columns: repeat(var(--grid-columns), minmax(0, 1fr));',
		'  gap: var(--space-2);', '  padding-inline: var(--space-4);', '}', ''
	].join('\n');
	return { type, spacing, css };
}
