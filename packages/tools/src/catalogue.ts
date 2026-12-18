// The production build precomputes these same exports as JSON, without importing all guides.
import { catalogueTools, tools as definitions } from './index';

export { CATEGORIES, starterRecipes } from './index';

export const tools = catalogueTools(definitions);
