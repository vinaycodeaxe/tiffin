import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
	readToolSettings,
	removeToolSettings,
	saveToolSettings,
	toolSettingKeys
} from './tool-settings';

beforeEach(() => {
	const data: Record<string, string> = {};
	vi.stubGlobal(
		'localStorage',
		Object.assign(data, {
			getItem: (key: string) => data[key] ?? null,
			setItem: (key: string, value: string) => (data[key] = value),
			removeItem: (key: string) => delete data[key]
		})
	);
});
afterEach(() => vi.unstubAllGlobals());

it('only writes on explicit save and clears one or all tools without disturbing other data', () => {
	localStorage.setItem('tiffin:prefs', 'other');
	expect(readToolSettings('image.example')).toBeNull();
	expect(toolSettingKeys()).toEqual([]);
	saveToolSettings('image.example', { format: 'png', wrap: false });
	saveToolSettings('data.example', { chart: 'line' });
	expect(readToolSettings('image.example')).toEqual({ format: 'png', wrap: false });
	removeToolSettings('image.example');
	expect(readToolSettings('image.example')).toBeNull();
	expect(readToolSettings('data.example')).toEqual({ chart: 'line' });
	removeToolSettings();
	expect(toolSettingKeys()).toEqual([]);
	expect(localStorage.getItem('tiffin:prefs')).toBe('other');
});

it('rejects extra fields and unlisted values on write and restore, including corrupted records', () => {
	const mixed = { wrap: true, file: 'private.csv' };
	expect(() => saveToolSettings('data.example', mixed)).toThrow();
	// @ts-expect-error Invalid choices must also be rejected at runtime.
	expect(() => saveToolSettings('data.example', { format: 'private.csv' })).toThrow();
	expect(toolSettingKeys()).toEqual([]);
	localStorage.setItem('tiffin:tool-settings:data.example', JSON.stringify(mixed));
	expect(() => readToolSettings('data.example')).toThrow();
	removeToolSettings('data.example');
	expect(readToolSettings('data.example')).toBeNull();
});
