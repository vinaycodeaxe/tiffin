import { CancelledError, messageDescription, uiLabel, type UiMessage } from '@tiffin/core';
import { isLoadFailure, loadError } from '#lib/offline.js';

/** What a studio is doing, one thing at a time: how far it is, and what went wrong. TaskStatus shows it. */
export class Task {
	busy = $state(false);
	/** Said only when it takes a moment, so quick work doesn't flicker or interrupt a screen reader. */
	doing = $state.raw<UiMessage>('');
	/** From 0 to 1, or null when there's nothing to measure. */
	progress = $state<number | null>(null);
	error = $state.raw<UiMessage>('');
	said = $state.raw<UiMessage>('');
	/** Why the code it needs didn't load. The work waits for retry() or clear(). */
	unloaded = $state.raw<UiMessage | null>(null);
	private decide?: (again: boolean) => void;
	private turn = 0;
	private timer?: ReturnType<typeof setTimeout>;

	/** False when the work failed, was cancelled, or something newer has started since. */
	async run(
		doing: UiMessage,
		work: (progress: (fraction: number) => void) => Promise<void>
	): Promise<boolean> {
		this.clear();
		const turn = this.turn;
		for (;;) {
			this.busy = true;
			this.timer = setTimeout(() => (this.doing = doing), 250);
			try {
				await work((fraction) => {
					if (turn === this.turn) this.progress = fraction;
				});
				if (turn !== this.turn) return false;
				this.rest();
				return true;
			} catch (error) {
				if (turn !== this.turn) return false;
				this.rest();
				if (!isLoadFailure(String(error))) {
					if (error instanceof CancelledError) this.said = uiLabel('Cancelled.');
					else this.error = messageDescription(error);
					return false;
				}
				this.unloaded = loadError(error);
				if (!(await new Promise<boolean>((decide) => (this.decide = decide)))) return false;
			}
		}
	}

	retry = (): void => {
		this.unloaded = null;
		this.decide?.(true);
	};

	clear(): void {
		this.turn++;
		this.rest();
		this.error = '';
		this.said = '';
		this.unloaded = null;
		this.decide?.(false);
	}

	private rest(): void {
		clearTimeout(this.timer);
		this.busy = false;
		this.doing = '';
		this.progress = null;
	}
}
