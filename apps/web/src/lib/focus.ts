import { tick } from 'svelte';

/**
 * After the control in use goes away, move focus to what replaced it, so people using a keyboard or screen reader
 * don't start again from the top of the page. Does nothing if they've already moved on.
 */
export async function keepFocus(
	next: () => HTMLElement | null | undefined,
	options?: FocusOptions
): Promise<void> {
	await tick();
	const active = document.activeElement;
	// Safari doesn't focus a button that's clicked, but the nearest thing around it that can take focus.
	if (!active || active === document.body || active.id === 'main') next()?.focus(options);
}
