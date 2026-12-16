import { expect, it } from 'vitest';
import { checklist } from '@tiffin/tools/lib/application';
import { initialFix } from './check';

it('does not lose a pixel on a format-only change, including at the GATE minimum', () => {
	for (const [width, height] of [
		[140, 60],
		[250, 87],
		[480, 160]
	] as const) {
		const rule =
			width === 140
				? checklist('ssc-chsl-2026').rules.signature!
				: checklist('gate-2027').rules.signature!;
		const settings = initialFix(
			{ name: 'scan.png', format: 'png', width, height, bytes: 400000 },
			rule
		);
		expect(settings).toMatchObject({ width, height, format: 'jpeg', fit: 'contain' });
	}
});

it('suggests a proportional fit or a bounded crop without automatically cropping', () => {
	const input = {
		name: 'scan.jpg',
		format: 'jpeg',
		width: 960,
		height: 320,
		bytes: 400000
	} as const;
	expect(initialFix(input, checklist('gate-2027').rules.signature!)).toMatchObject({
		width: 540,
		height: 180,
		fit: 'contain'
	});
	expect(initialFix(input, { format: 'jpeg', minRatio: 4 })).toMatchObject({
		width: 960,
		height: 240,
		fit: 'contain'
	});
});
