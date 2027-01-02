import { beforeEach, expect, it, vi } from 'vitest';
import { keptPractice, practiceKey, readPractice, removePractice, savePractice } from './practice';

class Memory {
	data = new Map<string, string>();
	getItem = (key: string) => this.data.get(key) ?? null;
	setItem = (key: string, value: string) => void this.data.set(key, value);
	removeItem = (key: string) => void this.data.delete(key);
}
beforeEach(() => {
	vi.stubGlobal('localStorage', new Memory());
	vi.stubGlobal('sessionStorage', new Memory());
});

it('stays in the tab until somebody asks to keep it', () => {
	expect(savePractice({ found: ['source'], fixed: [] }, false)).toBe(true);
	expect(keptPractice()).toBeNull();
	expect(readPractice()).toEqual({ found: ['source'], fixed: [], kept: false });

	savePractice({ found: ['source', 'price'], fixed: ['source'] }, true);
	// Another tab has only what was kept, and its own.
	sessionStorage.setItem(practiceKey, JSON.stringify({ found: ['token'], fixed: [] }));
	expect(readPractice()).toEqual({
		found: ['source', 'price', 'token'],
		fixed: ['source'],
		kept: true
	});

	savePractice({ found: ['source'], fixed: [] }, false);
	expect(keptPractice()).toBeNull();
	removePractice();
	expect(readPractice()).toEqual({ found: [], fixed: [], kept: false });
});

it('copes with damaged data and without storage', () => {
	localStorage.setItem(practiceKey, '{"found":[1,"price",null],"fixed":"all"}');
	sessionStorage.setItem(practiceKey, '{broken');
	expect(readPractice()).toEqual({ found: ['price'], fixed: [], kept: true });

	const blocked = () => {
		throw new Error('blocked');
	};
	vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
	vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
	expect(readPractice()).toEqual({ found: [], fixed: [], kept: false });
	expect(savePractice({ found: [], fixed: [] }, true)).toBe(false);
	expect(savePractice({ found: [], fixed: [] }, false)).toBe(true);
});
