import { expect, it } from 'vitest';
import { tools } from '@tiffin/tools';
import { loaders } from './loaders';
import { studioFiles } from './studio-code.server';

it('knows where every studio is, so that its page can ask for it right away', () => {
	expect([...studioFiles.keys()].sort()).toEqual(Object.keys(loaders).sort());
	const missing = tools.filter((t) => t.kind === 'studio' && !studioFiles.has(t.ui ?? ''));
	expect(missing.map((t) => t.id)).toEqual([]);
});
