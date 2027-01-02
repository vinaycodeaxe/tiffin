import type { Component } from 'svelte';
import { plain } from '#lib/i18n/languages.js';
import type { Tasks } from './tasks.svelte.js';

/** What the pages know about the work in this tab. The code for it comes with the first file (runtime.ts). */
export const tab = $state<{
	/** What the browser's tab says before the name of the page: how far its task is, or that it's over. */
	note: string;
	/** The task on this page is at work. */
	working: boolean;
	/**
	 * Tasks from before a refresh come back. Over once they're here, or don't come (hooks.client.ts). What it returns waits
	 * until the page shows its own, and wants to know since when somebody could scroll.
	 */
	back?: Promise<void | ((since: number) => Promise<void>)>;
	/** Everything that has begun, whichever page it's on. */
	tasks?: Tasks;
	/** Looks after the tasks, and shows those that aren't on this page. */
	TaskCenter?: Component;
	/** Shows the one that is. */
	screen?: typeof import('./screen.js');
}>({ note: '', working: false });

export const tabTitle = (title: string) => (tab.note ? `${plain(tab.note)} · ${title}` : title);
