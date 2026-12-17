// Shared by the lightweight catalogue, preview buttons and file runner.
export const CASE_MODES = [
	{ value: 'upper', label: 'UPPER CASE' },
	{ value: 'lower', label: 'lower case' },
	{ value: 'title', label: 'Title Case' },
	{ value: 'sentence', label: 'Sentence case' },
	{ value: 'camel', label: 'camelCase' },
	{ value: 'pascal', label: 'PascalCase' },
	{ value: 'snake', label: 'snake_case' },
	{ value: 'kebab', label: 'kebab-case' },
	{ value: 'constant', label: 'CONSTANT_CASE' },
	{ value: 'alternating', label: 'aLtErNaTiNg' },
	{ value: 'slug', label: 'URL slug' },
	{ value: 'dot', label: 'dot.case' },
	{ value: 'path', label: 'path/case' }
] as const;

export type CaseMode = (typeof CASE_MODES)[number]['value'];
