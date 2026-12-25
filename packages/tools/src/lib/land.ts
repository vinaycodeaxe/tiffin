/**
 * Land units used in India. A bigha or katha has no single size, so each place lists the size most often quoted
 * for it, and that size can be edited. Smaller and larger local units follow from it by their fixed ratio.
 *
 * `glossary`: the Government of India's Glossary of Revenue Terms (Department of Land Resources, 2026).
 * `tripura`: "Unit of land measurement in Tripura", the state's land records department.
 * Every other size appears in at least two independent references, which are not official.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { scaled } from './rational';
import { formatValue } from './units';

export type LandSource = 'common' | 'glossary' | 'tripura';

export interface LandUnit {
	id: string;
	label: string;
	/** Square feet in one unit: a size people can check in their record and edit. */
	sqft?: number;
	source?: LandSource;
	/** Otherwise a fixed ratio of an earlier unit in the list: [id, how many of them make one]. */
	of?: [string, number];
}

export interface LandPlace {
	id: string;
	/** A state or union territory, named as in lib/invoice.ts (already translated). */
	state: string;
	/** Tells apart the sizes used within one state. */
	place?: string;
	units: LandUnit[];
}

const bigha = (sqft: number, source: LandSource = 'common'): LandUnit => ({ id: 'bigha', label: uiLabel('Bigha'), sqft, source });
const biswa: LandUnit = { id: 'biswa', label: uiLabel('Biswa'), of: ['bigha', 1 / 20] };
const biswansi: LandUnit = { id: 'biswansi', label: uiLabel('Biswansi'), of: ['bigha', 1 / 400] };
const guntha = (sqft = 1089, source: LandSource = 'common'): LandUnit => ({ id: 'guntha', label: uiLabel('Guntha'), sqft, source });
const ankanam = (sqft: number): LandUnit => ({ id: 'ankanam', label: uiLabel('Ankanam'), sqft, source: 'common' });
const marla: LandUnit = { id: 'marla', label: uiLabel('Marla'), of: ['kanal', 1 / 20] };
const sarsai: LandUnit = { id: 'sarsai', label: uiLabel('Sarsai'), of: ['kanal', 1 / 180] };
const kanal = (sqft = 5445, source: LandSource = 'common'): LandUnit[] => [
	{ id: 'kanal', label: uiLabel('Kanal'), sqft, source },
	marla,
	sarsai
];
const biharKatha = (sqft: number): LandUnit[] => [
	{ id: 'katha', label: uiLabel('Katha'), sqft, source: 'common' },
	{ id: 'bigha', label: uiLabel('Bigha'), of: ['katha', 20] },
	{ id: 'dhur', label: uiLabel('Dhur'), of: ['katha', 1 / 20] }
];

export const LAND_PLACES: LandPlace[] = [
	{ id: 'ap', state: 'Andhra Pradesh', place: uiLabel('Coastal and most districts'), units: [ankanam(72), guntha()] },
	{ id: 'ap-south', state: 'Andhra Pradesh', place: uiLabel('Rayalaseema, such as Tirupati'), units: [ankanam(36), guntha()] },
	{
		id: 'as',
		state: 'Assam',
		units: [
			bigha(14_400, 'glossary'),
			{ id: 'katha', label: uiLabel('Katha'), of: ['bigha', 1 / 5] },
			{ id: 'lessa', label: uiLabel('Lessa'), of: ['bigha', 1 / 100] }
		]
	},
	{ id: 'br', state: 'Bihar', place: uiLabel('Patna and Arrah'), units: biharKatha(1361.25) },
	{ id: 'br-muzaffarpur', state: 'Bihar', place: uiLabel('Muzaffarpur and Vaishali'), units: biharKatha(1901.25) },
	{ id: 'br-saran', state: 'Bihar', place: uiLabel('Saran (Chhapra)'), units: biharKatha(1742.4) },
	{ id: 'br-champaran', state: 'Bihar', place: uiLabel('West Champaran (Bettiah)'), units: biharKatha(3267) },
	{ id: 'cg', state: 'Chhattisgarh', units: [] },
	{ id: 'dl', state: 'Delhi', units: [bigha(9075), biswa, biswansi] },
	{
		id: 'gj',
		state: 'Gujarat',
		place: uiLabel('North, central and most districts'),
		units: [{ id: 'bigha', label: uiLabel('Vigha'), sqft: 17_424, source: 'common' }, guntha(1089, 'glossary')]
	},
	{
		id: 'gj-south',
		state: 'Gujarat',
		place: uiLabel('Vadodara and the south'),
		units: [{ id: 'bigha', label: uiLabel('Vigha'), sqft: 23_958, source: 'common' }, guntha(1089, 'glossary')]
	},
	{ id: 'hr', state: 'Haryana', units: [...kanal(5445, 'glossary'), bigha(9075), biswa] },
	{ id: 'hp', state: 'Himachal Pradesh', units: [bigha(8712), biswa, biswansi, ...kanal()] },
	{ id: 'jk', state: 'Jammu and Kashmir', units: kanal() },
	{ id: 'jh', state: 'Jharkhand', place: uiLabel('Ranchi'), units: biharKatha(720) },
	{ id: 'jh-palamu', state: 'Jharkhand', place: uiLabel('Palamu'), units: biharKatha(1742.4) },
	{ id: 'ka', state: 'Karnataka', units: [guntha()] },
	{ id: 'kl', state: 'Kerala', units: [] },
	{ id: 'mp', state: 'Madhya Pradesh', place: uiLabel('Indore, Ujjain and most tables'), units: [bigha(12_000), biswa] },
	{ id: 'mp-north', state: 'Madhya Pradesh', place: uiLabel('Gwalior and Chambal'), units: [bigha(27_225), biswa] },
	{ id: 'mh', state: 'Maharashtra', units: [guntha()] },
	{ id: 'or', state: 'Odisha', place: uiLabel('Most districts (25 guntha to an acre)'), units: [guntha(1742.4)] },
	{ id: 'or-khordha', state: 'Odisha', place: uiLabel('Khordha and Nayagarh (55 guntha to an acre)'), units: [guntha(792)] },
	{ id: 'pb', state: 'Punjab', units: [...kanal(), bigha(9075), biswa] },
	{ id: 'pb-small', state: 'Punjab', place: uiLabel('Older 225 sq ft marla'), units: kanal(4500) },
	{ id: 'rj', state: 'Rajasthan', place: uiLabel('Pucca bigha'), units: [bigha(27_225), biswa, biswansi] },
	{ id: 'rj-kachha', state: 'Rajasthan', place: uiLabel('Kachha bigha'), units: [bigha(17_424), biswa, biswansi] },
	{ id: 'tn', state: 'Tamil Nadu', units: [{ id: 'ground', label: uiLabel('Ground'), sqft: 2400, source: 'common' }] },
	{ id: 'tg', state: 'Telangana', units: [guntha(), ankanam(72)] },
	{
		id: 'tr',
		state: 'Tripura',
		units: [
			{ id: 'kani', label: uiLabel('Kani'), sqft: 17_280, source: 'tripura' },
			{ id: 'ganda', label: uiLabel('Ganda'), of: ['kani', 1 / 20] }
		]
	},
	{ id: 'up', state: 'Uttar Pradesh', place: uiLabel('Pucca bigha: Lucknow, central and eastern districts'), units: [bigha(27_225), biswa, biswansi] },
	{ id: 'up-west', state: 'Uttar Pradesh', place: uiLabel('Small bigha: Meerut, Agra and other western districts'), units: [bigha(6806.25), biswa, biswansi] },
	{ id: 'up-kachha', state: 'Uttar Pradesh', place: uiLabel('Kachha bigha: a third of the pucca bigha'), units: [bigha(9075), biswa, biswansi] },
	{
		id: 'uk',
		state: 'Uttarakhand',
		units: [
			bigha(6804),
			biswa,
			{ id: 'nali', label: uiLabel('Nali'), sqft: 2160, source: 'common' },
			{ id: 'mutthi', label: uiLabel('Mutthi'), of: ['nali', 1 / 16] }
		]
	},
	{
		id: 'wb',
		state: 'West Bengal',
		units: [
			bigha(14_400),
			{ id: 'katha', label: uiLabel('Katha'), of: ['bigha', 1 / 20] },
			{ id: 'chatak', label: uiLabel('Chatak'), of: ['bigha', 1 / 320] }
		]
	},
	{ id: 'other', state: uiLabel('Another place'), units: [{ id: 'local', label: uiLabel('Local unit') }] }
];

const SQ_M = 1 / 0.09290304;

/** The same everywhere, so never edited. A cent, decimal or dismil is a hundredth of an acre. */
export const FIXED_UNITS: LandUnit[] = [
	{ id: 'sqft', label: uiLabel('Square foot (sq ft)'), sqft: 1 },
	{ id: 'sqyd', label: uiLabel('Square yard or gaj'), sqft: 9 },
	{ id: 'sqm', label: uiLabel('Square metre'), sqft: SQ_M },
	{ id: 'cent', label: uiLabel('Cent, decimal or dismil'), sqft: 435.6 },
	{ id: 'acre', label: uiLabel('Acre'), sqft: 43_560 },
	{ id: 'are', label: uiLabel('Are (100 square metres)'), sqft: 100 * SQ_M },
	{ id: 'hectare', label: uiLabel('Hectare'), sqft: 10_000 * SQ_M }
];

/** Units with a size of their own, which the page shows as editable square feet. */
export const editable = (place: LandPlace) => place.units.filter((unit) => !unit.of);

export function landPlace(id: string): LandPlace {
	const place = LAND_PLACES.find((p) => p.id === id);
	if (!place) throw new ToolError('Choose an option from the list.');
	return place;
}

function amount(text: string, label: UiMessage, places: number): number {
	const n = Number(scaled(text, places, label)) / 10 ** places;
	if (n <= 0) throw new ToolError(phrase('{label}: enter a number above zero.', { label: phrase(label) }));
	return n;
}

/** Finer than anyone measures land. More digits would only suggest a precision these sizes don't have. */
export function areaText(value: number): string {
	if (value < 0.001) return formatValue(value);
	return value.toLocaleString('en-IN', { maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 6 });
}

export interface LandRow {
	id: string;
	label: string;
	/** Square feet in one unit. */
	size: number;
	value: number;
}

/**
 * An area in every unit used at a place. `sizes` holds edited square feet by unit ID. Units that are a fixed
 * share of an edited one follow it, so a 6,000 sq ft bigha has biswa of 300 sq ft.
 */
export function convertLand(place: LandPlace, text: string, from: string, sizes: Record<string, string> = {}): LandRow[] {
	const known = new Map<string, number>();
	const units = [...place.units, ...FIXED_UNITS];
	for (const unit of units) {
		const edited = place.units.includes(unit) && !unit.of ? sizes[unit.id] : undefined;
		if (unit.of) known.set(unit.id, known.get(unit.of[0])! * unit.of[1]);
		else if (edited !== undefined || unit.sqft === undefined)
			known.set(unit.id, amount(edited ?? '', phrase('Square feet in one {unit}', { unit: phrase(unit.label) }), 4));
		else known.set(unit.id, unit.sqft);
	}
	const size = known.get(from);
	if (!size) throw new ToolError('Choose an option from the list.');
	const area = amount(text, uiLabel('Land area'), 6) * size;
	return units.map(({ id, label }) => ({ id, label, size: known.get(id)!, value: area / known.get(id)! }));
}
