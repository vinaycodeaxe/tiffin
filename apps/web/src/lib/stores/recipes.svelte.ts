import { browser } from '$app/env';
import type { Recipe } from '@tiffin/core';

export interface SavedRecipe extends Recipe {
	id: string;
	created: number;
	updated: number;
	runs: number;
	pinned?: boolean;
}

const KEY = 'tiffin:recipes';

class Recipes {
	items = $state<SavedRecipe[]>([]);

	constructor() {
		if (!browser) return;
		this.restore();
		// Saving writes the whole list, so another tab's changes must be in it, erasing them included.
		window.addEventListener('storage', (event) => {
			if (event.key === KEY || event.key === null) this.restore();
		});
	}

	private restore() {
		try {
			this.items = JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedRecipe[];
		} catch {
			this.items = [];
		}
	}

	private persist() {
		if (!browser) return;
		try {
			localStorage.setItem(KEY, JSON.stringify(this.items));
		} catch {
			/* storage full or blocked */
		}
	}

	get(id: string): SavedRecipe | undefined {
		return this.items.find((r) => r.id === id);
	}

	save(recipe: Recipe, id?: string): SavedRecipe {
		const now = Date.now();
		const existing = id ? this.get(id) : undefined;
		const saved: SavedRecipe = existing
			? { ...existing, ...recipe, id: existing.id, updated: now }
			: { ...recipe, id: crypto.randomUUID(), created: now, updated: now, runs: 0, pinned: true };
		this.items = existing
			? this.items.map((r) => (r.id === saved.id ? saved : r))
			: [saved, ...this.items];
		this.persist();
		return saved;
	}

	remove(id: string): void {
		this.items = this.items.filter((r) => r.id !== id);
		this.persist();
	}

	togglePin(id: string): void {
		this.items = this.items.map((r) => (r.id === id ? { ...r, pinned: !r.pinned } : r));
		this.persist();
	}

	markRun(id: string): void {
		this.items = this.items.map((r) =>
			r.id === id ? { ...r, runs: r.runs + 1, updated: Date.now() } : r
		);
		this.persist();
	}

	clear(): void {
		this.items = [];
		this.persist();
	}
}

export const recipes = new Recipes();
