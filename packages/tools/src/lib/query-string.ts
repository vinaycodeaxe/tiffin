import { phrase, ToolError, uiLabel } from '@tiffin/core';


export interface QueryField {
	name: string;
	value: string;
}

export const maxFields = 50;

/** Form encoding, not a link target. Keep the pairs as a list, including blank and repeated names. */
export function buildQuery(base: string, fields: QueryField[]) {
	if (fields.length > maxFields) throw new ToolError(phrase('Use up to {maxFields} fields.', { maxFields }));
	if (base.length + fields.reduce((size, field) => size + field.name.length + field.value.length, 0) > 16_384)
		throw new ToolError('Use up to 16,384 characters across the link and fields.');
	if (/\p{Cs}/u.test(base) || fields.some((f) => /\p{Cs}/u.test(f.name) || /\p{Cs}/u.test(f.value)))
		throw new ToolError('Replace the incomplete Unicode character.');
	let url: URL | undefined;
	const address = base.trim();
	if (address) {
		const invalid = uiLabel('Use an absolute http:// or https:// link without sign-in details, or leave it blank.');
		if (!/^https?:\/\/[^/@\\?#\s]+(?:[/?#]|$)/i.test(address) || /[\\\p{Cc}]/u.test(address))
			throw new ToolError(invalid);
		try {
			url = new URL(address);
			decodeURIComponent(url.href);
		} catch (e) {
			if (e instanceof TypeError) throw new ToolError(invalid);
			if (e instanceof URIError) throw new ToolError('The link contains an invalid percent escape or UTF-8 sequence.');
			throw e;
		}
	}
	const params = new URLSearchParams(url?.search);
	for (const field of fields) params.append(field.name, field.value);
	const plain = [...params].map(([name, value]) => `${name}=${value}`).join('&');
	const encoded = params.toString();
	if (url) url.search = encoded;
	return { plain, encoded, link: url?.href };
}
