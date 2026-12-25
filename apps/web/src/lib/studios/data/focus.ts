import { tick } from 'svelte';

/** Moves the focus on when the control that had it is gone. The target needs tabindex="-1". The first id found wins. */
export async function focusOn(...ids: string[]): Promise<void> {
	await tick();
	for (const id of ids) {
		const target = document.getElementById(id);
		if (target) return target.focus();
	}
}
