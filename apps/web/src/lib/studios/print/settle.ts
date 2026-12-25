/** Run once typing pauses. `current()` turns false when a newer change makes this result out of date. */
export function settle(run: (current: () => boolean) => void | Promise<void>, wait = 250) {
	let live = true;
	const timer = setTimeout(() => void run(() => live), wait);
	return () => {
		live = false;
		clearTimeout(timer);
	};
}
