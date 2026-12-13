import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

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
				projectService: { allowDefaultProject: ['scripts/*.mjs'] },
				tsconfigRootDir: import.meta.dirname
			},
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// TypeScript already checks undefined identifiers.
			'no-undef': 'off',
			// Tiffin is always served from the domain root (no `paths.base`), so plain hrefs are correct.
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
