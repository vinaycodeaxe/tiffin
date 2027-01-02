/** Texts without words that are still readable as they are: addresses, dates and data. Letters in them can be moved, though. */
const ENDINGS = 'com|org|net|edu|gov|info|io|dev|app|ai|tools|page|shop|in|de|fr|es|uk|eu|ch|at|it|nl|pl|pt|br|tr|vn|id|us|ca|au|jp|cn|ru|ir|pk|bd|gr|kr';
const HOST = `(?:[a-z\\d](?:[a-z\\d-]*[a-z\\d])?\\.)+(?:${ENDINGS})`;
const DATE = '(?:\\d{4}([-/.])(?:0?[1-9]|1[0-2])\\1(?:0?[1-9]|[12]\\d|3[01])|(?:0?[1-9]|[12]\\d|3[01])([-/.])(?:0?[1-9]|[12]\\d|3[01])\\2(?:\\d{4}|\\d{2}))';
const TIME = '(?:[01]?\\d|2[0-4]):[0-5]\\d(?::[0-5]\\d(?:[.,]\\d+)?)?(?:\\s?[ap]\\.?m\\.?)?(?:\\s?(?:Z|UTC|[+-]\\d{2}:?\\d{2}))?';
const FORMS = [
	/^(?:https?|ftp|file|wss?):\/\/\S+$/i,
	new RegExp(`^${HOST}(?::\\d+)?(?:[/?#]\\S*)?$`, 'i'),
	new RegExp(`^(?:mailto:)?[\\w.+-]+@${HOST}$`, 'i'),
	/^(?:\d{1,3}\.){3}\d{1,3}$/,
	new RegExp(`^(?:${DATE}(?:(?:T|,?\\s)${TIME})?|${TIME})$`, 'i'),
	/^(?:[a-z]:\\|\\\\|~?\/)(?:[^\\/\n]+[\\/])+[^\\/\n]*$/i,
	// How JSON begins, or a list of numbers. Then how HTML and XML begin.
	/^(?:[[{]\s*)+"(?:[^"\\\n]|\\.)*"\s*[:,\]}]/,
	/^\[\s*-?\d[\d.,\s-]*\]$/,
	/^<(?:!doctype\s|!--|\?xml\s|[a-z][\w:-]*(?:\s[^<>]*)?\/?>)/i
];
export const formed = (text: string): boolean => FORMS.some((form) => form.test(text.trim()));
