import { uiLabel } from '@tiffin/core';
const tracking = new Set([
	'utm_source', 'utm_campaign', 'utm_medium', 'utm_term', 'utm_content', 'utm_id',
	'utm_source_platform', 'utm_creative_format', 'utm_marketing_tactic',
	'gclid', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'twclid', 'li_fat_id',
	'mc_cid', 'mc_eid', 'igshid'
]);
const uncertain = uiLabel('The link is ambiguous. Leave it unchanged.');
const signed = uiLabel('This link may be signed, private or time-limited. Leave it unchanged.');

function protectedKey(key: string) {
	const name = key.toLowerCase().replace(/[^a-z0-9]/g, '');
	return /signature|token|hmac|credential|signed|password|secret|auth|xamz|xgoog|accesskey|keypair|expires|apikey|checksum|sig$/.test(name)
		|| /^(?:s|sig|sign|h|hash|digest|mac|key|policy|exp|expiry|nonce|code|state|sv|se|hdnts|hdnea|jwt|googleaccessid)$/.test(name);
}

export interface TrackingField {
	index: number;
	name: string;
	raw: string;
}

/** Parse for validation only. URLSearchParams would also rewrite spaces, tildes and escapes. */
export function cleanLink(input: string, selected: readonly number[] = []) {
	const unchanged = (reason: string) => ({ output: input, fields: [] as TrackingField[], reason });
	if (!input) return unchanged('');
	if (input.length > 32_768) return unchanged(uiLabel('Use a link of up to 32,768 characters. Nothing was changed.'));
	if (!/^https?:\/\/[^/?#]+/i.test(input) || /[\s\\\p{Cc}\p{Cf}]/u.test(input)) return unchanged(uncertain);
	try {
		const url = new URL(input);
		const decoded = decodeURIComponent(input);
		if (url.username || url.password || /[\p{Cc}\p{Cf}]/u.test(decoded) || /^https?:\/\/[^/?#]*[@%]/i.test(input)) return unchanged(uncertain);
		if (/\/(?:signed|signature|s--[^/]+--|token)(?:[=/?#]|$)/i.test(decoded)) return unchanged(signed);
		const hash = input.indexOf('#');
		const link = hash < 0 ? input : input.slice(0, hash);
		const fragment = input.slice(link.length);
		if (decodeURIComponent(fragment.slice(1)).split(/[?&;]/).some((part) => part.includes('=') && protectedKey(part.split('=', 1)[0]!)))
			return unchanged(signed);
		const q = link.indexOf('?');
		if (q < 0) return unchanged(uiLabel('No known tracking fields in the query.'));
		const query = link.slice(q + 1);
		if (/[;?]/.test(query)) return unchanged(uncertain);
		const parts = query.split('&');
		if (parts.length > 256) return unchanged(uiLabel('Too many query fields to review. Nothing was changed.'));
		const fields: TrackingField[] = [];
		const remove = new Set<number>();
		for (const [index, raw] of parts.entries()) {
			const name = decodeURIComponent(raw.split('=', 1)[0]!.replace(/\+/g, ' '));
			if (protectedKey(name)) return unchanged(signed);
			if (/[&=;#?%]/.test(name)) return unchanged(uncertain);
			if (!tracking.has(name.toLowerCase())) continue;
			fields.push({ index, name, raw });
			if (selected.includes(index)) remove.add(index);
		}
		if (!fields.length) return unchanged(uiLabel('No known tracking fields in the query.'));
		const keep = parts.filter((_, index) => !remove.has(index));
		return { fields, reason: '', output: link.slice(0, q) + (keep.length ? '?' + keep.join('&') : '') + fragment };
	} catch (error) {
		if (error instanceof TypeError || error instanceof URIError) return unchanged(uncertain);
		throw error;
	}
}
