import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

// `pnpm lint` checks the Svelte files apart from all others. TypeScript builds the whole project again at each switch
// between the two, so together they take many times as long.
export default defineConfig(
	includeIgnoreFile(gitignorePath),
	{
		ignores: ['static/**', 'build/**', '.svelte-kit/**', 'test-results/**', 'playwright-report/**']
	},
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ['scripts/*.mjs', 'scripts/*.d.mts'] },
				tsconfigRootDir: import.meta.dirname
			},
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// TypeScript already checks undefined identifiers.
			'no-undef': 'off',
			// App links go through link()/toolHref() (see the base-path rule below), which this rule
			// doesn't recognise: it only accepts SvelteKit's resolve().
			'svelte/no-navigation-without-resolve': 'off',
			// User data (CSV cells, JWT claims, JSON leaves) is stringified on purpose.
			'@typescript-eslint/no-base-to-string': 'off',
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
			]
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		// Tiffin can be served under a base path (BASE_PATH, e.g. /tiffin), so app URLs are built with
		// link(), toolHref() or assetUrl() from #lib instead of '/…' literals.
		files: ['src/**/*.svelte', 'src/**/*.ts'],
		ignores: ['src/service-worker/**', 'src/**/*.test.ts'],
		rules: {
			'no-restricted-syntax': [
				'error',
				...[
					'SvelteAttribute[key.name="href"] > SvelteLiteral[value=/^\\u002F/]',
					'SvelteAttribute[key.name="href"] > SvelteMustacheTag > Literal[value=/^\\u002F/]',
					'SvelteAttribute[key.name="href"] > SvelteMustacheTag > TemplateLiteral > TemplateElement:first-child[value.raw=/^\\u002F/]',
					'Property[key.name="href"] > Literal[value=/^\\u002F/]',
					'Property[key.name="href"] > TemplateLiteral > TemplateElement:first-child[value.raw=/^\\u002F/]',
					'CallExpression[callee.name=/^(goto|fetch)$/] > Literal:first-child[value=/^\\u002F/]',
					'CallExpression[callee.name=/^(goto|fetch)$/] > TemplateLiteral:first-child > TemplateElement:first-child[value.raw=/^\\u002F/]'
				].map((selector) => ({
					selector,
					message:
						'Tiffin may be served under a base path: use link() for pages or assetUrl() for files (#lib/paths.js).'
				}))
			]
		}
	},
	{
		// Build scripts are plain Node ESM without types.
		files: ['scripts/**/*.mjs'],
		...ts.configs.disableTypeChecked
	},
	{
		// The service worker is type-checked against SvelteKit's WebWorker config.
		files: ['src/service-worker/**/*.ts'],
		languageOptions: {
			parserOptions: {
				projectService: false,
				project: './src/service-worker/tsconfig.json',
				tsconfigRootDir: import.meta.dirname
			},
			globals: { ...globals.serviceworker }
		}
	}
);
