import { TOOL_COUNT } from '#lib/registry.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ toolCount: TOOL_COUNT });
