// SPDX licence ids in licence expressions and free-form licence notes ("MIT (OpenAI Whisper) / Apache-2.0 (ONNX
// conversion)"), as published at /licenses/texts/<id>.txt. Shared by the build scripts (licenses.config.js)
// and the About page.

/** Deprecated SPDX ids and their current form, the name the text is published under. */
const CURRENT = /** @type {Record<string, string>} */ ({
	'AGPL-3.0': 'AGPL-3.0-only',
	'GPL-2.0': 'GPL-2.0-only',
	'GPL-2.0+': 'GPL-2.0-or-later',
	'GPL-3.0': 'GPL-3.0-only',
	'GPL-3.0+': 'GPL-3.0-or-later',
	'LGPL-2.0': 'LGPL-2.0-only',
	'LGPL-2.0+': 'LGPL-2.0-or-later',
	'LGPL-2.1': 'LGPL-2.1-only',
	'LGPL-2.1+': 'LGPL-2.1-or-later',
	'LGPL-3.0': 'LGPL-3.0-only',
	'LGPL-3.0+': 'LGPL-3.0-or-later'
});

/** Ids without a digit; any other word without one ("OpenAI", "conversion") isn't an id. */
const WORDS = new Set(['MIT', 'ISC', 'Zlib', 'Unlicense', 'WTFPL', 'blessing', 'X11', 'NCSA']);

/** The current SPDX id for an id (deprecated ones are renamed). */
export const currentId = (/** @type {string} */ id) => CURRENT[id] ?? id;

/**
 * The SPDX licence ids in an expression or note, in their current form; exceptions after WITH are left out.
 * @param {string} [text]
 * @returns {string[]}
 */
export function licenceIds(text = '') {
	/** @type {Set<string>} */
	const ids = new Set();
	const tokens = text.split(/[\s()/,;]+/).filter(Boolean);
	for (let i = 0; i < tokens.length; i++) {
		const t = /** @type {string} */ (tokens[i]);
		if (t === 'WITH') i++;
		else if (
			!['AND', 'OR'].includes(t) &&
			/^[A-Za-z0-9][\w.+-]*$/.test(t) &&
			(WORDS.has(t) || /\d/.test(t))
		)
			ids.add(currentId(t));
	}
	return [...ids];
}

/**
 * A licence as text and links: [{ text: 'Apache-2.0', id: 'Apache-2.0' }, { text: ' / ' }, …], where `id` is
 * set for the ids that have a published text.
 * @param {string} text
 * @param {Iterable<string>} published ids with a text at /licenses/texts/<id>.txt
 * @returns {{ text: string, id?: string }[]}
 */
export function licenceParts(text, published) {
	const have = new Set(published);
	return text
		.split(/([A-Za-z0-9][\w.+-]*)/)
		.filter(Boolean)
		.map((part) => {
			const id = licenceIds(part)[0];
			return id && have.has(id) && part !== 'WITH' ? { text: part, id } : { text: part };
		});
}
