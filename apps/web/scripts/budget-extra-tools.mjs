// Stands in for '@tiffin/tools' in builds made by budget-growth.mjs (vite.config.ts aliases it when
// BUDGET_EXTRA_TOOLS is set): the real catalogue plus the placeholder tools from budget-placeholders.mjs,
// inlined at build time, to measure how much a page's first load grows per tool.
import { tools as real } from '@tiffin/tools/index';

export * from '@tiffin/tools/index';

/* global __BUDGET_EXTRA_TOOLS__ */
/** @type {import('@tiffin/core').ToolDefinition[]} */
export const tools = [...real, ...__BUDGET_EXTRA_TOOLS__];
