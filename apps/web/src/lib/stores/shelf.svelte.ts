import { browser } from '$app/env';
import { sniffBlob, type TFile } from '@tiffin/core';
import { idb } from '#lib/storage/idb.js';
import { prefs } from './prefs.svelte';

export interface ShelfItem extends TFile {
	id: string;
	added: number;
	/** Tool that produced it (undefined for user files). */
	from?: string;
}

interface Stored {
	id: string;
	name: string;
	type: string;
	added: number;
	from?: string;
	blob: Blob;
}

const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/** Normalise a picked/dropped File into a TFile with a trustworthy MIME type. */
export async function toTFile(
	file: File | Blob,
	name = (file as File).name ?? 'file'
): Promise<TFile> {
	const sniffed = await sniffBlob(file, name);
	// Trust the bytes for binary formats; fall back to the browser's type for unknown ones.
	const type =
		sniffed === 'application/octet-stream' && !GENERIC.has(file.type) ? file.type : sniffed;
	return { name, type, blob: file };
}

const id = () => crypto.randomUUID();

class Shelf {
	items = $state<ShelfItem[]>([]);
	/** Ids selected for the next action. */
	selected = $state<string[]>([]);
	loaded = $state(false);

	get bytes(): number {
		return this.items.reduce((n, f) => n + f.blob.size, 0);
	}

	async load(): Promise<void> {
		if (!browser || this.loaded) return;
		this.loaded = true;
		if (!prefs.keepShelf) return;
		try {
			const stored = await idb.all<Stored>('shelf');
			const existing = new Set(this.items.map((i) => i.id));
			const restored = stored.filter((s) => !existing.has(s.id)).map((s) => ({ ...s }));
			this.items = [...restored.sort((a, b) => a.added - b.added), ...this.items];
		} catch {
			/* storage unavailable */
		}
	}

	async addFiles(files: (File | Blob)[]): Promise<ShelfItem[]> {
		const t = await Promise.all(files.map((f) => toTFile(f)));
		return this.add(t);
	}

	add(files: TFile[], from?: string): ShelfItem[] {
		const now = Date.now();
		const items = files.map(({ name, type, blob }, i) => ({
			name,
			type,
			blob,
			id: id(),
			added: now + i,
			...(from ? { from } : {})
		}));
		this.items = [...this.items, ...items];
		if (prefs.keepShelf) for (const it of items) void idb.put<Stored>('shelf', it).catch(() => {});
		return items;
	}

	/** The entries of these files. One that's here already isn't stored a second time: it can be a large video. */
	entries(files: TFile[], from?: string): ShelfItem[] {
		const entry = ({ blob, name }: TFile) =>
			this.items.find((item) => item.blob === blob && item.name === name);
		this.add(
			files.filter((file) => !entry(file)),
			from
		);
		return files.map((file) => entry(file)!);
	}

	remove(ids: string[]): void {
		const drop = new Set(ids);
		this.items = this.items.filter((i) => !drop.has(i.id));
		this.selected = this.selected.filter((s) => !drop.has(s));
		for (const i of ids) void idb.delete('shelf', i).catch(() => {});
	}

	reorder(from: number, to: number): void {
		const next = [...this.items];
		const [moved] = next.splice(from, 1);
		if (moved) next.splice(to, 0, moved);
		this.items = next;
	}

	/** Takes the files off the screen, not out of storage. */
	hide(): void {
		this.items = [];
		this.selected = [];
	}

	/** Fails if files kept from earlier visits may still be stored. */
	async clear(): Promise<void> {
		this.hide();
		await idb.clear('shelf');
	}

	/** Called when the "keep files" preference changes. */
	async syncPersistence(): Promise<void> {
		if (prefs.keepShelf)
			for (const it of this.items) await idb.put<Stored>('shelf', it).catch(() => {});
		else await idb.clear('shelf').catch(() => {});
	}

	get(ids: string[]): ShelfItem[] {
		const map = new Map(this.items.map((i) => [i.id, i]));
		return ids.map((i) => map.get(i)).filter((x): x is ShelfItem => !!x);
	}
}

export const shelf = new Shelf();
