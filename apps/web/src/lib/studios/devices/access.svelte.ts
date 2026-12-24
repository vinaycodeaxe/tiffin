import { onMount } from 'svelte';
import { phrase, type UiMessage } from '@tiffin/core';

const nameOf = (error: unknown) => (error as DOMException | undefined)?.name;

/** The person, the browser or the system said no. */
export const isBlocked = (error: unknown) =>
	['NotAllowedError', 'SecurityError'].includes(nameOf(error) ?? '');

/** Why a camera, microphone or screen didn't open, or null for an unusual reason. */
export function accessProblem(error: unknown, what: string): UiMessage | null {
	const name = nameOf(error);
	if (isBlocked(error))
		return phrase(
			'Access to the {what} was blocked. Allow it in your browser’s site settings, then try again.',
			{ what: phrase(what) }
		);
	if (name === 'NotFoundError' || name === 'OverconstrainedError')
		return phrase('No {what} was found on this device.', { what: phrase(what) });
	if (name === 'NotReadableError')
		return phrase('The {what} is in use by another app. Close it and try again.', {
			what: phrase(what)
		});
	return null;
}

export const turnOff = (stream?: MediaStream) => stream?.getTracks().forEach((t) => t.stop());

/** The microphones, cameras and speakers on this device. Browsers name them only after permission. */
export class DeviceList {
	private all = $state.raw<MediaDeviceInfo[]>([]);

	constructor() {
		onMount(() => {
			const media = navigator.mediaDevices;
			if (!media?.enumerateDevices) return;
			const refresh = () => void this.refresh();
			refresh();
			media.addEventListener?.('devicechange', refresh);
			return () => media.removeEventListener?.('devicechange', refresh);
		});
	}

	async refresh() {
		try {
			this.all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.deviceId);
		} catch {
			// The list is a convenience: the browser's own choice still works.
		}
	}

	of(kind: MediaDeviceKind) {
		return this.all.filter((d) => d.kind === kind);
	}
}
