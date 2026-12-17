import { currency } from '@tiffin/tools/lib/invoice';
import { formatNumber } from '@tiffin/tools/lib/money';

/** Numeric money cells are in minor units; the pane and each exported row identify the currency. */
export function figures(code: string) {
	const { locale, decimals } = currency(code);
	const scale = 10 ** decimals;
	const format = new Intl.NumberFormat(locale, {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals
	});
	return {
		decimals,
		scale,
		amount: (n: number) => format.format(Math.abs(n) < 0.5 ? 0 : n / scale),
		number: (n: number) => formatNumber(n, locale, 4),
		percent: (n: number | null, unavailable = 'Not defined') =>
			n === null ? unavailable : `${formatNumber(n, locale, 4)}%`
	};
}
