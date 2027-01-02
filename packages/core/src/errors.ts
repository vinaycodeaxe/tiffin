import { MessageError, uiLabel, type UiMessage } from './message';
import { messageDescription, ToolError } from './types';

/** What to tell people about a failure, and apart from that the technical text, if nobody wrote it for them. */
export function explainError(error: unknown): { message: UiMessage; technical?: string } {
	if (error instanceof MessageError) {
		const message = messageDescription(error);
		return error.cause === undefined ? { message } : { message, technical: technically(error.cause) };
	}
	const { name = '', message = '', hint } = (error ?? {}) as { name?: string; message?: string; hint?: string };
	if (hint) return { message: new ToolError(message, hint).description };
	return { message: plainly(name, message), technical: technically(error) };
}

function technically(error: unknown): string {
	const { name, message } = (error ?? {}) as Partial<Error>;
	return !message ? String(error) : !name || name === 'Error' ? message : `${name}: ${message}`;
}

function plainly(name: string, message: string): UiMessage {
	if (/out of memory|allocation/i.test(message) || (name === 'RangeError' && /array|buffer|string/i.test(message)))
		return new ToolError('This device ran out of memory.', 'Close other tabs, choose a smaller file or use a computer.').description;
	if (name === 'QuotaExceededError') return new ToolError('There isn’t enough free space on this device.', 'Free up some space and try again.').description;
	if (name === 'NotReadableError' || name === 'NotFoundError')
		return new ToolError('The file can’t be read any more.', 'It may have been moved, changed or deleted. Add it again.').description;
	return uiLabel('Something went wrong.');
}

export class CancelledError extends Error {
	constructor() {
		super('Cancelled');
		this.name = 'AbortError';
	}
}
