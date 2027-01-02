import { expect, it } from 'vitest';
import { keepSizes } from './languages';

it('keeps the width in front of the height where people read from right to left', () => {
	const shown = (text: string) => keepSizes(text).replace('\u2066', '[').replace('\u2069', ']');
	expect(shown('أطلس · 1080 × 1920 px')).toBe('أطلس · [1080 × 1920] px');
	expect(shown('جواز سفر — 3.5×4.5 cm، 20–50 KB')).toBe('جواز سفر — [3.5×4.5] cm، 20–50 KB');
	expect(shown('عکس ۴۰۰۰\u00a0×\u00a0۳۰۰۰ پیکسلی')).toBe('عکس [۴۰۰۰\u00a0×\u00a0۳۰۰۰] پیکسلی');
	// A formula of numbers stays together, and one with words in it runs like the words.
	expect(shown('25 ÷ 200 × 100 · مثلًا')).toBe('[25 ÷ 200 × 100] · مثلًا');
	expect(shown('أجر آخر شهر ÷ 26 × 15 × سنوات الخدمة')).toBe(
		'أجر آخر شهر ÷ 26 × 15 × سنوات الخدمة'
	);
});
