/** Where printers hold US Letter, from Unicode CLDR plus Bolivia and the Dominican Republic. Everywhere else uses A4. */
const LETTER_REGIONS = new Set(['BO', 'BZ', 'CA', 'CL', 'CO', 'CR', 'DO', 'GT', 'MX', 'NI', 'PA', 'PH', 'PR', 'SV', 'US', 'VE']);

/** The usual paper for a language tag such as 'en-IN' (A4) or 'en-US' (Letter). */
export function paperForLocale(locale: string | undefined): 'a4' | 'letter' {
	const region = /[-_]([A-Za-z]{2})\b/.exec(locale ?? '')?.[1]?.toUpperCase();
	return region && LETTER_REGIONS.has(region) ? 'letter' : 'a4';
}
