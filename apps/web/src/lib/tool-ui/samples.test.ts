import { tools } from '@tiffin/tools';
import { expect, it } from 'vitest';
import { samples } from './samples';

it('has a sample for every tool that offers one', () => {
	const offered = tools.filter((tool) => tool.sample).map((tool) => tool.id);
	// This studio has its own button.
	expect(Object.keys(samples).sort()).toEqual([...offered, 'pdf.whatsapp'].sort());
});
