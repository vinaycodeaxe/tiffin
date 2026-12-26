/** What the Office engine's card shows. The engine's code (OfficeEngine.svelte) finds out what's true for this device. */
export interface OfficeLook {
	/** Whether the engine is here is known. Until then, the card is as for somebody without it. */
	checked: boolean;
	busy: boolean;
	ready: boolean;
	lite: boolean;
	/** Says what the engine costs. */
	offer: boolean;
}

export const unchecked: OfficeLook = {
	checked: false,
	busy: true,
	ready: false,
	lite: false,
	offer: true
};
