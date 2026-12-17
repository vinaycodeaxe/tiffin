import { ToolError } from '@tiffin/core';

export function preview<T>(read: () => T) {
	try {
		return { ok: true as const, value: read() };
	} catch (error) {
		if (!(error instanceof ToolError)) throw error;
		return { ok: false as const, error: error.message };
	}
}
