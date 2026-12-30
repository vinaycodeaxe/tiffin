/**
 * Tells somebody who does something else meanwhile that their run is over. The browser shows the message itself, so
 * nothing leaves the device. Phones suspend a page in the background, so it's for computers.
 */
import { getDevice } from '#lib/engine/executor.js';
import type { RunState } from '#lib/engine/run.svelte.js';
import { assetUrl } from '#lib/paths.js';

/** Runs of about this many seconds are worth a message. */
const LONG = 60;

/** Once the run turns out to be long, if this browser can do it. */
export function offerBell(run: RunState): void {
	if (run.bell || (run.seconds < LONG && !run.minutes)) return;
	if (
		getDevice().platform === 'desktop' &&
		'Notification' in window &&
		navigator.serviceWorker?.controller &&
		Notification.permission !== 'denied'
	)
		run.bell = 'offered';
}

/** Only a press on the button gets here, so nobody is asked out of the blue. */
export async function setBell(run: RunState): Promise<void> {
	const answer = await Notification.requestPermission();
	if (answer !== 'default') run.bell = answer === 'granted' ? 'on' : 'blocked';
}

/** Not while they are looking at the page anyway. */
export async function ring(run: RunState, title: string, body: string): Promise<void> {
	const wanted = run.bell === 'on' && (document.hidden || !document.hasFocus());
	run.bell = undefined;
	if (!wanted) return;
	const worker = await navigator.serviceWorker.getRegistration();
	await worker?.showNotification(title, {
		body,
		icon: assetUrl('/icons/icon-192.png'),
		tag: 'tiffin-run',
		// The service worker brings this page to the front.
		data: location.href
	});
}
