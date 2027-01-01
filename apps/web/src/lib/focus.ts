import { tick } from 'svelte';

type Target = () => HTMLElement | null | undefined;

/** The first button in `area` that can be pressed now. */
export const firstButton = (area: ParentNode | null | undefined) =>
	area?.querySelector<HTMLElement>('button:not(:disabled, [hidden] *)');

/** Whether the control in use has gone away or can't be used any more. */
function lost(): boolean {
	const active = document.activeElement;
	return (
		!active ||
		active === document.body ||
		// Safari doesn't focus a button that's clicked, but the nearest thing around it that can take focus.
		active.id === 'main' ||
		active.matches(':disabled, [hidden] *')
	);
}

/**
 * After the control in use goes away, move focus to what replaced it, so people using a keyboard or screen reader
 * don't start again from the top of the page. Does nothing if they've already moved on.
 */
export async function keepFocus(next: Target, options?: FocusOptions): Promise<void> {
	await tick();
	if (lost()) next()?.focus(options);
}

/** What the page shows now was there before a refresh, too (app.html). So it and the keyboard stay where they are. */
export const cameBack = () => 'back' in document.documentElement.dataset;

/** After a “Clear” that goes away with what it cleared: back to the tool's first step, its file button. */
export const focusFile = (options?: FocusOptions) =>
	keepFocus(() => firstButton(document.querySelector('main .drop')), options);

/**
 * For an area whose buttons come and go, as while a file opens. When the one in use goes away, the keyboard moves to the
 * first that can be pressed, or waits here until one can. `next` is where it goes when the whole area goes away.
 */
export function holdFocus(next?: Target) {
	return (area: HTMLElement) => {
		let held = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const moved = (e: FocusEvent) => (held = area.contains(e.target as Node));
		const changes = new MutationObserver(() => {
			// A tool that moves the focus itself goes first.
			timer ??= setTimeout(() => {
				timer = undefined;
				if (held && lost()) firstButton(area)?.focus({ preventScroll: true });
			});
		});
		document.addEventListener('focusin', moved);
		changes.observe(area, { childList: true, subtree: true, attributeFilter: ['disabled'] });
		return () => {
			clearTimeout(timer);
			changes.disconnect();
			document.removeEventListener('focusin', moved);
			if (held && next) void keepFocus(next, { preventScroll: true });
		};
	};
}
