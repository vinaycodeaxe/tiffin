// Only the tools that can be a step of a recipe. Like catalogue.ts, the production build has these exports as JSON.
import { catalogueTools, tools as definitions } from './index';

export { CATEGORIES } from './index';

export const tools = catalogueTools(definitions).filter(({ kind }) => kind === 'transform');
