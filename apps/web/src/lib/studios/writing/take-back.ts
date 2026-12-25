/**
 * Undo what was just put in a text box, because it doesn't fit. `maxlength` would cut a paste short without a word.
 * The cursor goes back to where it was.
 */
export function takeBack(box: HTMLTextAreaElement, text: string): void {
	const cursor = box.selectionEnd - (box.value.length - text.length);
	box.value = text;
	box.setSelectionRange(cursor, cursor);
}
