import type { RunContext, UiMessage } from '@tiffin/core';

/** What a message says, apart from its numbers and names. */
function saying(message: UiMessage | undefined): string {
	if (typeof message !== 'object') return message ?? '';
	const what = message.values?.what;
	return message.source + (what && typeof what === 'object' ? saying(what) : '');
}

/** Ten ticks a second keep the page free. One that says something new always gets through. */
export function paced(tell: RunContext['progress']): RunContext['progress'] {
	let at = -Infinity;
	let said = '';
	return (fraction, message, stage) => {
		const now = performance.now();
		const says = `${stage} ${saying(message)}`;
		if (now - at < 100 && fraction < 1 && says === said) return;
		at = now;
		said = says;
		tell(fraction, message, stage);
	};
}
