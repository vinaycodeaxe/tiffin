import { expect, it } from 'vitest';
import { roomAhead } from './ahead';

it('loads ahead only where that is not in the way', () => {
	const fast = { effectiveType: '4g', downlink: 8 };
	expect(roomAhead(fast, 400)).toBe(true);
	expect(roomAhead({ ...fast, saveData: true }, 400)).toBe(false);
	expect(roomAhead({ ...fast, effectiveType: '3g' }, 400)).toBe(false);
	expect(roomAhead({ ...fast, downlink: 1.65 }, 400)).toBe(false);
});

it('goes by the page’s own time where the browser does not say how fast it is', () => {
	expect(roomAhead(undefined, 900)).toBe(true);
	expect(roomAhead(undefined, 2600)).toBe(false);
	expect(roomAhead(undefined, 0), 'still loading').toBe(false);
});
