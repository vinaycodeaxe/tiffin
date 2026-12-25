import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { isLoadFailure, loadError, loadFailure, shouldSaveAllTools } from './offline';

describe('downloading every tool in the background', () => {
	const auto = { all: false, auto: true };

	it('requires a reported fast Wi-Fi or Ethernet connection', () => {
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'wifi' }, auto, false)).toBe(true);
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'ethernet' }, auto, false)).toBe(true);
	});

	it('never happens on a first visit unless the user asked for every tool', () => {
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'wifi' }, auto, true)).toBe(false);
		expect(shouldSaveAllTools({ effectiveType: '4g' }, { all: true, auto: false }, true)).toBe(
			true
		);
	});

	it('waits on mobile data, slow or unknown connections, and in browsers that do not say', () => {
		expect(shouldSaveAllTools({ effectiveType: '4g' }, auto, false)).toBe(false);
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'cellular' }, auto, false)).toBe(false);
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'bluetooth' }, auto, false)).toBe(false);
		expect(shouldSaveAllTools({ effectiveType: '4g', type: 'unknown' }, auto, false)).toBe(false);
		expect(shouldSaveAllTools({ effectiveType: '3g', type: 'wifi' }, auto, false)).toBe(false);
		expect(shouldSaveAllTools({}, auto, false)).toBe(false);
		expect(shouldSaveAllTools(undefined, auto, false)).toBe(false);
	});

	it('never happens with Data Saver on or when switched off', () => {
		const wifi = { effectiveType: '4g', type: 'wifi' };
		expect(shouldSaveAllTools({ ...wifi, saveData: true }, auto, false)).toBe(false);
		expect(
			shouldSaveAllTools({ effectiveType: '4g', saveData: true }, { all: true, auto: true }, false)
		).toBe(false);
		expect(shouldSaveAllTools(wifi, { all: false, auto: false }, false)).toBe(false);
	});

	it('keeps every tool up to date once the user asked for all of them, on any connection', () => {
		const all = { all: true, auto: false };
		expect(shouldSaveAllTools({ effectiveType: '3g', type: 'cellular' }, all, false)).toBe(true);
		expect(shouldSaveAllTools(undefined, all, false)).toBe(true);
	});
});

describe('a tool that cannot load its code', () => {
	it('is recognised from the errors Chromium, Firefox and Safari report', () => {
		for (const message of [
			'Failed to fetch dynamically imported module: https://tiffin.tools/_app/immutable/chunks/x.js',
			'error loading dynamically imported module: https://tiffin.tools/_app/immutable/chunks/x.js',
			'Importing a module script failed.',
			'Failed to fetch',
			'Load failed',
			'NetworkError when attempting to fetch resource.',
			'Aborted(both async and sync fetching of the wasm failed). Build with -sASSERTIONS for more info.'
		])
			expect(isLoadFailure(message), message).toBe(true);
		expect(isLoadFailure('This PDF is encrypted.')).toBe(false);
		expect(isLoadFailure(undefined)).toBe(false);
	});

	it('explains what to do, offline or after an update', () => {
		expect(loadFailure(false).message).toMatch(/isn't saved for offline use yet/);
		expect(loadFailure(false).hint).toMatch(/Settings/);
		expect(loadFailure(true).hint).toMatch(/refresh the page/);
	});

	it('explains failed imports that way, and describes any other error as it is', () => {
		const imported = new TypeError('Importing a module script failed.');
		expect(loadError(imported)).toEqual(loadFailure().description);
		const tooBig = new ToolError('This file is too big.', 'Choose a smaller one.');
		expect(loadError(tooBig)).toEqual(tooBig.description);
		expect(loadError(new Error('No canvas'))).toBe('No canvas');
	});
});
