/** A plain string is a static message. Dynamic messages travel through workers without losing
 * the distinction between app copy and values (including arbitrary file names). */
export type UiMessage = string | Phrase;
export interface Phrase {
	source: string;
	values?: MessageValues;
}
export type MessageValues = Record<string, string | number | boolean | bigint | null | undefined | Phrase>;
export type Translator = (source: string, values?: MessageValues) => string;

/** Mark an English label for extraction when it doubles as a stable choice or is displayed later. */
export function uiLabel<T extends string>(source: T): T {
	return source;
}

/** Only explicitly nested phrases are translated. A string argument is always verbatim. */
export function phrase(source: UiMessage, values?: MessageValues): Phrase {
	return typeof source === 'string' ? { source, values } : source;
}

/** Puts the values into a text. It can do more to each part that has some, or to the rest. */
export type Fill = (text: string, values?: (part: string) => string) => string;

export function renderMessage(
	message: UiMessage,
	lookup: (source: string) => string = (s) => s,
	fill: Fill = (text, put) => put?.(text) ?? text
): string {
	const { source, values }: Phrase = typeof message === 'string' ? { source: message } : message;
	return fill(
		lookup(source),
		values &&
			((part) =>
				part.replace(/\{([a-zA-Z]\w*)\}/g, (token: string, key: string) => {
					if (!Object.hasOwn(values, key)) return token;
					const value = values[key];
					return value && typeof value === 'object' ? renderMessage(value, lookup, fill) : String(value ?? '');
				}))
	);
}

/** Pure helpers can be used outside the UI, where their result must stay in English. */
export const english: Translator = (source, values) =>
	values ? renderMessage(phrase(source, values)) : source;

/** Preserve the Error contract and diagnostic text independently of the viewer's language. */
export class MessageError extends Error {
	constructor(readonly detail: UiMessage, options?: ErrorOptions) {
		super(renderMessage(detail), options);
	}
}
