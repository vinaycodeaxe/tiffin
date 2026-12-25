import { parseColor } from './color';

export interface Texture {
	kind: 'dots' | 'stripes' | 'noise';
	direction: 'horizontal' | 'vertical' | 'diagonal';
	size: number;
	amount: number;
	seed: number;
	ink: string;
	paper: string;
}

export function patternPlan(t: Texture) {
	const { size, kind, direction, ink, paper, seed, amount } = t;
	if (!Number.isInteger(size) || size < 8 || size > 256) return { error: 'Use a whole tile size from 8 to 256 px.' } as const;
	if (![ink,paper].every(c => /^#[0-9a-f]{6}$/i.test(c))) return { error: 'Use six-digit HEX colours.' } as const;
	if (!Number.isInteger(amount) || amount < 1 || amount > 100) return { error: 'Use an amount from 1% to 100%.' } as const;
	const band = Math.max(1,Math.round(size * amount / 100));
	if (kind === 'noise') {
		if (!Number.isInteger(seed) || seed < 1 || seed > 999999) return { error: 'Use a whole number from 1 to 999,999 as the grain seed.' } as const;
		return { band, css: '' };
	}
	const angle = direction === 'vertical' ? '90deg' : '180deg';
	const gradient = kind === 'dots'
		? `radial-gradient(circle at center, ${ink} ${band/2}px, ${paper} ${band/2}px)`
		: direction === 'diagonal'
			? `repeating-linear-gradient(135deg, ${ink} 0 ${50 * band/size}%, ${paper} ${50*band/size}% 50%)`
			: `linear-gradient(${angle}, ${ink} ${band}px, ${paper} ${band}px)`;
	return { band, css: `background: ${gradient} 0 0 / ${size}px ${size}px repeat;` };
}

export function drawPattern(g: CanvasRenderingContext2D, t: Texture, band: number) {
	const { size, kind, ink, paper, direction } = t;
	g.fillStyle = paper;
	g.fillRect(0,0,size,size);
	g.fillStyle = ink;
	if (kind === 'dots') {
		g.beginPath();
		g.arc(size/2,size/2,band/2,0,Math.PI*2);
		g.fill();
	} else if (kind === 'stripes' && direction !== 'diagonal') {
		g.fillRect(0,0,direction === 'vertical' ? band : size, direction === 'vertical' ? size : band);
	} else {
		const pixels = g.getImageData(0,0,size,size);
		const colour = parseColor(ink)!;
		const channels = [colour.r,colour.g,colour.b].map(v => Math.round(v*255));
		let seed = t.seed;
		for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
			let mix: number;
			if (kind === 'noise') {
				seed ^= seed << 13;
				seed ^= seed >>> 17;
				seed ^= seed << 5;
				mix = (seed >>> 0) / 2**32 * t.amount/100;
			} else {
				// One complete period in either axis, measured at pixel centres.
				mix = (x+y+1)%size < band ? 1 : 0;
			}
			for (let c=0; c<3; c++) {
				const at = (y*size+x)*4+c;
				pixels.data[at] = pixels.data[at]! * (1-mix) + channels[c]! * mix;
			}
		}
		g.putImageData(pixels,0,0);
	}
}
