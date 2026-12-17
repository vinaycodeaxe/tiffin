import { expect, it } from 'vitest';
import { componentCss, componentTheme, type ComponentStyle } from '../src/lib/component-css';
import { buildPalette } from '../src/lib/design-palette';
import { fluidScale, type ScaleSettings } from '../src/lib/fluid-scale';
import { paletteAse, readAse } from '../src/lib/palette';
import { patternPlan } from '../src/lib/pattern';

it('preserves a seed, rotates its complement and scores the actual export colours', () => {
	const palette = buildPalette('#ff0000', 'Complementary', 5, '#ffffff');
	expect(palette.groups?.map(g => g.base)).toEqual(['#ff0000','#00ffff']);
	const shades = palette.groups!.flatMap(g => g.shades);
	expect(shades).toHaveLength(10);
	expect(shades.find(c => c.hex === '#ff0000')).toMatchObject({ratio: '3.99:1', grade: 'Large only'});
	expect(readAse(paletteAse(shades))).toEqual(shades.map(c => c.hex));
	for (const seed of ['#000000','#fafafa','#ffffff']) {
		const neutral = buildPalette(seed, 'Square', 3, '#000000');
		expect(neutral.groups).toHaveLength(1);
		expect(neutral.groups![0]!.shades.map(c => c.hex)).toContain(seed);
	}
	expect(buildPalette('red;', 'Triadic', 5, '#000000').css).toBeUndefined();
});

it('serializes independent component states and never exports invalid fields', () => {
	const model: ComponentStyle = {
		surface: false, radii:[1,2,3,4], stroke: 1, paddingX: 8, paddingY: 4, states: componentTheme(false)
	};
	model.states.Hover.fill = '#003399';
	expect(componentCss(model,'Hover').preview).toContain('background-color: #003399;');
	const rest = componentCss(model,'Rest');
	expect(rest.preview).not.toContain('#003399');
	expect(rest.css).toContain('border-radius: 1px 2px 3px 4px');
	expect(rest.css).toContain('box-shadow: 0px 4px 10px 0px #1713322e, 0px 1px 2px 0px #1713322e');
	model.states.Focus.shadows[0]!.blur = NaN;
	expect(componentCss(model,'Rest').css).toBeUndefined();
	model.states.Focus.shadows = [];
	model.states.Disabled.border = 'red;display:none';
	expect(componentCss(model,'Rest').css).toBeUndefined();
});

it('clamps both type and spacing to their endpoints and validates the grid', () => {
	const model: ScaleSettings = {minWidth:320,maxWidth:1280,minType:16,maxType:24,minSpace:4,maxSpace:8,columns:12,ratio:1.25};
	for (const [width,type,space] of [[240,16,4],[800,20,6],[1600,24,8]] as const) {
		const scale = fluidScale(model,width);
		expect(scale.type![0]!.pixels).toBeCloseTo(type);
		expect(scale.spacing![0]!.pixels).toBeCloseTo(space);
	}
	for (const change of [{maxWidth: 320}, {minType: 0}, {minSpace: 8,columns: 24}, {ratio: NaN}])
		expect(fluidScale({...model,...change},800).css).toBeUndefined();
});

it('keeps the repeat period even for odd stripe lengths; noise has no CSS approximation', () => {
	const settings = { kind: 'stripes', direction: 'diagonal', size: 15, amount: 40, seed: 32, ink:'#123456', paper:'#ededed' } as const;
	expect(patternPlan(settings)).toMatchObject({band: 6, css: 'background: repeating-linear-gradient(135deg, #123456 0 20%, #ededed 20% 50%) 0 0 / 15px 15px repeat;'});
	expect(patternPlan({...settings,kind:'noise'}).css).toBe('');
	expect(patternPlan({...settings,size:9.2}).error).toBeTruthy();
});
