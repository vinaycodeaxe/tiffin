/** What the page around a tool knows about its run. */
export const tab = $state({
	/** What the browser's tab says before the name of the page: how far it is, or that it's over. */
	note: '',
	working: false
});

export const tabTitle = (title: string) => (tab.note ? `${tab.note} · ${title}` : title);
