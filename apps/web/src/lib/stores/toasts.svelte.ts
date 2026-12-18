import type { UiMessage } from '@tiffin/core';

export type ToastKind = 'info' | 'success' | 'error' | 'celebrate';

export interface Toast {
	id: number;
	kind: ToastKind;
	title: UiMessage;
	body?: UiMessage;
	action?: { label: string; run: () => void };
}

class Toasts {
	items = $state<Toast[]>([]);
	private next = 1;

	show(t: Omit<Toast, 'id'>, ms = t.kind === 'error' ? 8000 : 4500): number {
		const id = this.next++;
		this.items = [...this.items.slice(-3), { ...t, id }];
		if (ms > 0) setTimeout(() => this.dismiss(id), ms);
		return id;
	}

	dismiss(id: number): void {
		this.items = this.items.filter((t) => t.id !== id);
	}
}

export const toasts = new Toasts();
