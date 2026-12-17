import { ToolError } from '@tiffin/core';

/** A partly typed amount or an unsuitable column is an expected, visible validation error. */
export function evaluate<T>(calculate: () => T) {
	try {
		return { result: calculate(), error: '' };
	} catch (e) {
		if (!(e instanceof ToolError)) throw e;
		return { result: null, error: e.message };
	}
}
