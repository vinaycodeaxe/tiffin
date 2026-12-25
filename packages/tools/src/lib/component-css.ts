import { phrase, uiLabel } from '@tiffin/core';
import { contrastRatio, formatRatio, parseColor } from './color';

export const states = ['Rest', 'Hover', 'Focus', 'Pressed', 'Disabled'] as const;
export type State = (typeof states)[number];
export const stateNames: Record<State, string> = {
	Rest: uiLabel('Normal state'), Hover: uiLabel('Hover'), Focus: uiLabel('Focused'), Pressed: uiLabel('Pressed'), Disabled: uiLabel('Disabled')
};
export interface Shadow {
	x: number;
	y: number;
	blur: number;
	spread: number;
	ink: string;
	opacity: number;
	inset: boolean;
}
interface Paint {
	ink: string;
	fill: string;
	border: string;
	shadows: Shadow[];
}

export function newShadow(): Shadow {
	return { x: 0, y: 4, blur: 10, spread: 0, ink: '#171332', opacity: 18, inset: false };
}

export function componentTheme(surface: boolean): Record<State, Paint> {
	const ink = surface ? '#14142d' : '#ffffff';
	const rest = surface ? '#ffffff' : '#4437bf';
	const hover = surface ? '#f2f1ff' : '#392a9e';
	const edge = surface ? '#b8b3d6' : '#322883';
	return {
		Rest: { ink, fill: rest, border: edge, shadows: [newShadow(), { ...newShadow(), y: 1, blur: 2 }] },
		Hover: { ink, fill: hover, border: edge, shadows: [{ ...newShadow(), y: 8, blur: 18 }] },
		Focus: { ink, fill: rest, border: edge, shadows: [newShadow()] },
		Pressed: { ink, fill: surface ? '#ddd9ff' : '#241685', border: edge, shadows: [{ ...newShadow(), y: 2, blur: 4, inset: true }] },
		Disabled: { ink: '#4b5065', fill: '#e9eaf0', border: '#c4c7d6', shadows: [] }
	};
}

export interface ComponentStyle {
	surface: boolean;
	radii: [number,number,number,number];
	paddingX: number;
	paddingY: number;
	stroke: number;
	states: Record<State, Paint>;
}

const colour = (value: string) => /^#[a-f0-9]{6}$/i.test(value);
const valid = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
const suffix: Record<State, string> = { Rest:'', Hover:':hover', Focus:':focus-visible', Pressed:':active', Disabled:':is(:disabled, [aria-disabled="true"])' };

/** Only emit fixed selectors, verified hex colours and bounded numeric lengths. */
export function componentCss(model: ComponentStyle, selected: State) {
	if (!model.radii.every(n => valid(n, 0, 160)) || ![model.paddingX, model.paddingY].every(n => valid(n,0,64)) || !valid(model.stroke,0,12))
		return { error: 'Use whole pixels: corners 0–160, padding 0–64, border 0–12.' } as const;
	const selector = model.surface ? '.surface' : '.button';
	const common = [
		`display: ${model.surface ? 'block' : 'inline-block'};`,
		'box-sizing: border-box;', 'font: inherit;',
		`padding: ${model.paddingY}px ${model.paddingX}px;`,
		`border-radius: ${model.radii.map(r => `${r}px`).join(' ')};`,
		`border: ${model.stroke}px solid;`
	];
	let preview = '';
	const rules: string[] = [];
	for (const state of states) {
		const { ink, fill, border, shadows } = model.states[state];
		if (![ink, fill, border].every(colour)) return { error: phrase('Use six-digit HEX colours for {state}.', { state: phrase(stateNames[state]) }) } as const;
		const layers: string[] = [];
		for (const layer of shadows) {
			if (![layer.x,layer.y,layer.spread].every(n => valid(n,-64,64)) || !valid(layer.blur,0,128) ||
				!valid(layer.opacity,0,100) || !colour(layer.ink))
				return { error: phrase('Check the {state} shadow. Use whole pixels from −64 to 64, blur 0–128 and opacity 0–100%.', { state: phrase(stateNames[state]) }) } as const;
			const alpha = Math.round(255 * layer.opacity / 100).toString(16).padStart(2,'0');
			layers.push(`${layer.inset ? 'inset ' : ''}${layer.x}px ${layer.y}px ${layer.blur}px ${layer.spread}px ${layer.ink}${alpha}`);
		}
		const declarations = [
			`color: ${ink};`, `background-color: ${fill};`, `border-color: ${border};`,
			`box-shadow: ${layers.join(', ') || 'none'};`
		];
		if (state === 'Focus') declarations.push('outline: 3px solid currentColor;', 'outline-offset: -5px;');
		if (state === selected) preview = [...common,...declarations].join(' ');
		rules.push(`${selector}${suffix[state]} {\n  ${[...(state === 'Rest' ? common : []), ...declarations].join('\n  ')}\n}`);
	}
	const paint = model.states[selected];
	const contrast = contrastRatio(parseColor(paint.ink)!, parseColor(paint.fill)!);
	return { preview, css: rules.join('\n\n') + '\n', contrast: formatRatio(contrast), passes: contrast >= 4.5 };
}
