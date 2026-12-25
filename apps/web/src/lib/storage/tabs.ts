type Change = 'changed' | 'erased';

/** Messages to and from this site's other tabs about something they all store. */
export function tabs(name: string) {
	let channel: BroadcastChannel | null | undefined;
	/** None where the browser blocks this site's data: Firefox refuses these too. */
	function open(): BroadcastChannel | null {
		if (channel === undefined)
			try {
				channel = new BroadcastChannel(name);
			} catch {
				channel = null;
			}
		return channel;
	}
	return {
		tell: (change: Change) => open()?.postMessage(change),
		/** Returns a function that stops. */
		onChange: (listener: (change: Change) => void): (() => void) => {
			const receive = (e: MessageEvent<Change>) => listener(e.data);
			open()?.addEventListener('message', receive);
			return () => open()?.removeEventListener('message', receive);
		}
	};
}
