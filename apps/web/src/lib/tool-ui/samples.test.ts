import { tools } from '@tiffin/tools';
import { expect, it, vi } from 'vitest';

const run = vi.fn();
vi.mock('#lib/engine/executor.js', () => ({ executor: { run } }));
const { sampleFiles, samples } = await import('./samples');

it('has a sample for every tool that offers one', () => {
	const offered = tools.filter((tool) => tool.sample).map((tool) => tool.id);
	// This studio has its own button.
	expect(Object.keys(samples).sort()).toEqual([...offered, 'pdf.whatsapp'].sort());
});

it('makes nothing when it was cancelled while its code was loading', async () => {
	for (const tool of tools.filter((tool) => tool.sample))
		await expect(sampleFiles(tool, AbortSignal.abort()), tool.id).rejects.toThrow();
	expect(run).not.toHaveBeenCalled();
});
