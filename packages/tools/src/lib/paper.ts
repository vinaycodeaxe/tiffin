/** Where printers hold US Letter, from Unicode CLDR plus Bolivia and the Dominican Republic. Everywhere else uses A4. */
const LETTER_REGIONS = new Set(['BO', 'BZ', 'CA', 'CL', 'CO', 'CR', 'DO', 'GT', 'MX', 'NI', 'PA', 'PH', 'PR', 'SV', 'US', 'VE']);

/** Zones where a browser in “English (US)” isn't in the US, as on many laptops in India. Printers in Manila do hold Letter. */
const FAR_FROM_US = /^(?:Asia\/(?!Manila$)|(?:Africa|Australia|Europe|Indian)\/)/;

/** The usual paper for a language tag such as 'en-IN' (A4) or 'en-US' (Letter), corrected by a time zone if there is one. */
export function paperForLocale(locale: string | undefined, timeZone?: string): 'a4' | 'letter' {
	const region = /[-_]([A-Za-z]{2})\b/.exec(locale ?? '')?.[1]?.toUpperCase();
	if (region === 'US' && timeZone && FAR_FROM_US.test(timeZone)) return 'a4';
	return region && LETTER_REGIONS.has(region) ? 'letter' : 'a4';
}

/** The paper to start with on this device, also in a worker. Where somebody already chose one, that stays. */
export function usualPaper(): 'a4' | 'letter' {
	return paperForLocale(globalThis.navigator?.language, Intl.DateTimeFormat().resolvedOptions().timeZone);
}
