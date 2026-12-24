/** Decimal, letters and Roman numerals, as Word numbers list items. */
export function formatListNumber(n: number, format: string | undefined): string {
	const roman = (v: number) => {
		const table: [number, string][] = [
			[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
			[50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
		];
		let out = '';
		for (const [k, s] of table)
			while (v >= k) {
				out += s;
				v -= k;
			}
		return out;
	};
	const letters = (v: number) => {
		let out = '';
		for (let x = v; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(97 + ((x - 1) % 26)) + out;
		return out;
	};
	switch (format) {
		case 'lowerLetter':
			return letters(n);
		case 'upperLetter':
			return letters(n).toUpperCase();
		case 'lowerRoman':
			return roman(n);
		case 'upperRoman':
			return roman(n).toUpperCase();
		case 'decimalZero':
			return String(n).padStart(2, '0');
		default:
			return String(n);
	}
}
