import { ToolRegistry, type ToolMeta } from '@tiffin/core';
import { CATEGORIES, tools } from '@tiffin/tools/steps';
import { taskQuery, type Lookup } from './search';
import { FEATURED, toolSearch } from './tool-search';

/* The recipe builder's part of the catalogue (registry.ts). It shows them all at once, so it has them from the start. */

export const stepTools = new ToolRegistry(tools);
export { CATEGORIES, FEATURED };

const { toolMatches } = toolSearch(stepTools, CATEGORIES);

export const searchSteps = (query: string, translate?: Lookup): ToolMeta[] =>
	toolMatches(taskQuery(query), tools.length, translate).hits;
