import { TOOL_COUNT } from '#lib/registry.js';
import type { PageServerLoad } from './$types';

// The licences published at /licenses/texts/<id>.txt (scripts/write-licenses.mjs), found when prerendering.
const licenceTexts = Object.keys(import.meta.glob('/licenses/texts/*.txt', { query: '?url' }))
	.map((path) => path.slice(path.lastIndexOf('/') + 1, -'.txt'.length))
	.sort();

export const load: PageServerLoad = () => ({ toolCount: TOOL_COUNT, licenceTexts });
