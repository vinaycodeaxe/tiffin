/** Unit conversion with exact definitions (NIST/SI), including Indian units like tola, gaj, guntha and cent. */

export interface Unit {
	id: string;
	label: string;
	symbol: string;
	/** Size in the category's base unit (ignored for temperature). */
	factor: number;
}

export interface UnitCategory {
	id: string;
	label: string;
	base: string;
	units: Unit[];
}

const u = (id: string, label: string, symbol: string, factor: number): Unit => ({ id, label, symbol, factor });

export const CATEGORIES: UnitCategory[] = [
	{
		id: 'length',
		label: 'Length',
		base: 'm',
		units: [
			u('nm', 'Nanometre', 'nm', 1e-9),
			u('um', 'Micrometre', 'µm', 1e-6),
			u('mm', 'Millimetre', 'mm', 1e-3),
			u('cm', 'Centimetre', 'cm', 1e-2),
			u('m', 'Metre', 'm', 1),
			u('km', 'Kilometre', 'km', 1e3),
			u('in', 'Inch', 'in', 0.0254),
			u('ft', 'Foot', 'ft', 0.3048),
			u('yd', 'Yard', 'yd', 0.9144),
			u('mi', 'Mile', 'mi', 1609.344),
			u('nmi', 'Nautical mile', 'nmi', 1852)
		]
	},
	{
		id: 'mass',
		label: 'Weight',
		base: 'kg',
		units: [
			u('mg', 'Milligram', 'mg', 1e-6),
			u('g', 'Gram', 'g', 1e-3),
			u('kg', 'Kilogram', 'kg', 1),
			u('quintal', 'Quintal', 'q', 100),
			u('t', 'Tonne', 't', 1000),
			u('ct', 'Carat', 'ct', 0.0002),
			u('tola', 'Tola', 'tola', 0.0116638038),
			u('oz', 'Ounce', 'oz', 0.028349523125),
			u('ozt', 'Troy ounce', 'oz t', 0.0311034768),
			u('lb', 'Pound', 'lb', 0.45359237),
			u('st', 'Stone', 'st', 6.35029318),
			u('ton-us', 'Short ton (US)', 'ton', 907.18474),
			u('ton-uk', 'Long ton (UK)', 'ton', 1016.0469088)
		]
	},
	{
		id: 'temperature',
		label: 'Temperature',
		base: 'c',
		units: [u('c', 'Celsius', '°C', 1), u('f', 'Fahrenheit', '°F', 1), u('k', 'Kelvin', 'K', 1)]
	},
	{
		id: 'area',
		label: 'Area',
		base: 'm2',
		units: [
			u('cm2', 'Square centimetre', 'cm²', 1e-4),
			u('m2', 'Square metre', 'm²', 1),
			u('ha', 'Hectare', 'ha', 1e4),
			u('km2', 'Square kilometre', 'km²', 1e6),
			u('in2', 'Square inch', 'in²', 0.00064516),
			u('ft2', 'Square foot', 'ft²', 0.09290304),
			u('yd2', 'Square yard (gaj)', 'yd²', 0.83612736),
			u('acre', 'Acre', 'ac', 4046.8564224),
			u('mi2', 'Square mile', 'mi²', 2589988.110336),
			u('are', 'Are', 'a', 100),
			u('cent', 'Cent (1/100 acre)', 'cent', 40.468564224),
			u('guntha', 'Guntha (1/40 acre)', 'guntha', 101.17141056)
		]
	},
	{
		id: 'volume',
		label: 'Volume',
		base: 'l',
		units: [
			u('ml', 'Millilitre', 'ml', 1e-3),
			u('l', 'Litre', 'l', 1),
			u('m3', 'Cubic metre', 'm³', 1000),
			u('tsp', 'Teaspoon (US)', 'tsp', 0.00492892159375),
			u('tbsp', 'Tablespoon (US)', 'tbsp', 0.01478676478125),
			u('floz', 'Fluid ounce (US)', 'fl oz', 0.0295735295625),
			u('cup', 'Cup (US)', 'cup', 0.2365882365),
			u('pt', 'Pint (US)', 'pt', 0.473176473),
			u('qt', 'Quart (US)', 'qt', 0.946352946),
			u('gal', 'Gallon (US)', 'gal', 3.785411784),
			u('gal-uk', 'Gallon (UK)', 'gal (UK)', 4.54609),
			u('in3', 'Cubic inch', 'in³', 0.016387064),
			u('ft3', 'Cubic foot', 'ft³', 28.316846592)
		]
	},
	{
		id: 'speed',
		label: 'Speed',
		base: 'mps',
		units: [
			u('mps', 'Metre per second', 'm/s', 1),
			u('kmh', 'Kilometre per hour', 'km/h', 1 / 3.6),
			u('mph', 'Mile per hour', 'mph', 0.44704),
			u('kn', 'Knot', 'kn', 1852 / 3600),
			u('fps', 'Foot per second', 'ft/s', 0.3048)
		]
	},
	{
		id: 'data',
		label: 'Data size',
		base: 'B',
		units: [
			u('bit', 'Bit', 'bit', 1 / 8),
			u('B', 'Byte', 'B', 1),
			u('kB', 'Kilobyte (1000)', 'kB', 1e3),
			u('MB', 'Megabyte (1000²)', 'MB', 1e6),
			u('GB', 'Gigabyte (1000³)', 'GB', 1e9),
			u('TB', 'Terabyte (1000⁴)', 'TB', 1e12),
			u('KiB', 'Kibibyte (1024)', 'KiB', 1024),
			u('MiB', 'Mebibyte (1024²)', 'MiB', 1024 ** 2),
			u('GiB', 'Gibibyte (1024³)', 'GiB', 1024 ** 3),
			u('TiB', 'Tebibyte (1024⁴)', 'TiB', 1024 ** 4),
			u('kbit', 'Kilobit', 'kbit', 125),
			u('Mbit', 'Megabit', 'Mbit', 125_000),
			u('Gbit', 'Gigabit', 'Gbit', 125_000_000)
		]
	},
	{
		id: 'time',
		label: 'Time',
		base: 's',
		units: [
			u('ms', 'Millisecond', 'ms', 1e-3),
			u('s', 'Second', 's', 1),
			u('min', 'Minute', 'min', 60),
			u('h', 'Hour', 'h', 3600),
			u('day', 'Day', 'd', 86_400),
			u('week', 'Week', 'wk', 604_800),
			u('month', 'Month (average)', 'mo', 2_629_746),
			u('year', 'Year (365.2425 days)', 'yr', 31_556_952)
		]
	},
	{
		id: 'energy',
		label: 'Energy',
		base: 'J',
		units: [
			u('J', 'Joule', 'J', 1),
			u('kJ', 'Kilojoule', 'kJ', 1e3),
			u('cal', 'Calorie', 'cal', 4.184),
			u('kcal', 'Kilocalorie (food Calorie)', 'kcal', 4184),
			u('Wh', 'Watt-hour', 'Wh', 3600),
			u('kWh', 'Kilowatt-hour (electricity unit)', 'kWh', 3.6e6),
			u('BTU', 'British thermal unit', 'BTU', 1055.05585262),
			u('eV', 'Electronvolt', 'eV', 1.602176634e-19)
		]
	},
	{
		id: 'pressure',
		label: 'Pressure',
		base: 'Pa',
		units: [
			u('Pa', 'Pascal', 'Pa', 1),
			u('kPa', 'Kilopascal', 'kPa', 1e3),
			u('MPa', 'Megapascal', 'MPa', 1e6),
			u('bar', 'Bar', 'bar', 1e5),
			u('mbar', 'Millibar', 'mbar', 100),
			u('atm', 'Atmosphere', 'atm', 101_325),
			u('psi', 'Pound per square inch', 'psi', 6894.757293168361),
			u('mmHg', 'Millimetre of mercury', 'mmHg', 133.322387415),
			u('inHg', 'Inch of mercury', 'inHg', 3386.389)
		]
	}
];

export const category = (id: string): UnitCategory | undefined => CATEGORIES.find((c) => c.id === id);
export const unit = (cat: UnitCategory, id: string): Unit | undefined => cat.units.find((x) => x.id === id);

function toCelsius(v: number, from: string): number {
	return from === 'f' ? ((v - 32) * 5) / 9 : from === 'k' ? v - 273.15 : v;
}
function fromCelsius(c: number, to: string): number {
	return to === 'f' ? (c * 9) / 5 + 32 : to === 'k' ? c + 273.15 : c;
}

/** Convert `value` between two units of the same category. */
export function convert(value: number, categoryId: string, from: string, to: string): number {
	const cat = category(categoryId);
	if (!cat) throw new RangeError(`Unknown category ${categoryId}`);
	if (categoryId === 'temperature') return fromCelsius(toCelsius(value, from), to);
	const a = unit(cat, from);
	const b = unit(cat, to);
	if (!a || !b) throw new RangeError(`Unknown unit in ${categoryId}`);
	return a === b ? value : (value * a.factor) / b.factor;
}

/** Below absolute zero? (temperature only) */
export function belowAbsoluteZero(value: number, from: string): boolean {
	return toCelsius(value, from) < -273.15 - 1e-9;
}

/** Up to 12 significant digits without float noise: 0.1 + 0.2 → "0.3". */
export function significant(n: number, digits = 12): number {
	if (!Number.isFinite(n) || n === 0) return n === 0 ? 0 : n;
	return Number(n.toPrecision(digits));
}

/** Human display: plain digits for everyday sizes, scientific notation for the very large or small. */
export function formatValue(n: number, locale = 'en-IN'): string {
	if (!Number.isFinite(n)) return '—';
	const v = significant(n, 10);
	const abs = Math.abs(v);
	if (abs !== 0 && (abs >= 1e15 || abs < 1e-6)) return v.toExponential(6).replace(/\.?0+e/, 'e');
	return v.toLocaleString(locale, { maximumFractionDigits: abs >= 1 ? 6 : 10 });
}
