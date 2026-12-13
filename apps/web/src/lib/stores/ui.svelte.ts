class Ui {
	paletteOpen = $state(false);
	/** Files waiting to be picked up by the next tool page (from Magic Drop / shelf). */
	handoff = $state<string[]>([]);
	updateReady = $state(false);
}

export const ui = new Ui();
