import { untrack } from 'svelte';
import type { HexEditor, Scan } from './editor.svelte.js';

/** Files up to this size are looked through again by themselves after a change. */
const QUICK = 8 * 1024 * 1024;

/** Looks through the file as soon as somebody wants to see it, and again after changes if that's quick. Call it in a component. */
export function keepFresh(
	editor: () => HexEditor,
	scan: () => Scan<unknown>,
	run: () => void
): void {
	$effect(() => {
		const { version, size } = editor();
		const { task, version: known } = untrack(scan);
		if (known === version || untrack(() => task.busy && known < 0)) return;
		if (known < 0) return untrack(run);
		if (size > QUICK) return;
		const timer = setTimeout(run, 500);
		return () => clearTimeout(timer);
	});
}
