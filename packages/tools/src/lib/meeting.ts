/** Working hours in several time zones across one calendar day. Clock changes come from the browser's own zone data. */
import { phrase, ToolError } from '@tiffin/core';
import { addDays, dayNumber, parseISODate, type YMD } from './dates';
import { isValidZone, wallTime, wallToInstant, zoneOffset } from './datetime';

export const MIN_PLACES = 2;
export const MAX_PLACES = 8;
const MINUTE = 60_000;
/** Every current UTC offset is a multiple of 15 minutes, so a quarter of an hour never straddles two of them. */
const STEP = 15;
const DAY = 1440;

export interface MeetingPlace {
	name: string;
	zone: string;
	/** Working hours as HH:MM. An end before the start runs into the next morning; the same time means all day. */
	from: string;
	to: string;
}

export interface LocalTime {
	/** Minutes since local midnight. */
	minute: number;
	date: YMD;
	/** Days from the planned date: -1 is the day before. */
	shift: number;
	/** Milliseconds ahead of UTC. */
	offset: number;
	working: boolean;
}

export interface MeetingSpan {
	start: number;
	end: number;
}

export interface MeetingDay {
	start: number;
	end: number;
	/** The start of every hour on the first place's clock: 23 or 25 of them when its clocks change. */
	hours: number[];
	/** Stretches when the whole meeting fits everyone's working hours. */
	windows: MeetingSpan[];
	/** The most places at work for a whole meeting, and the first and last time it could start. */
	best: { count: number; starts: MeetingSpan[] };
	/** Places whose clocks change during the day, with their offset before and after. */
	changes: { index: number; at: number; before: number; after: number }[];
}

function minutes(text: string, place: string): number {
	const match = /^(\d{2}):(\d{2})$/.exec(text);
	const value = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
	if (!match || Number(match[1]) > 23 || Number(match[2]) > 59)
		throw new ToolError(phrase('{place}: enter working hours like 09:00 and 17:30.', { place }));
	return value;
}

const midnight = (d: YMD, zone: string) => wallToInstant(Date.UTC(d.y, d.m - 1, d.d), zone).ms;

/** A place's own clock and date at an instant, and whether the next `length` minutes are working hours there. */
export function localTime(ms: number, place: MeetingPlace, planned: YMD, length = STEP): LocalTime {
	const wall = wallTime(ms, place.zone);
	const date = { y: wall.year, m: wall.month, d: wall.day };
	const minute = wall.hour * 60 + wall.minute;
	const from = minutes(place.from, place.name);
	const to = minutes(place.to, place.name);
	// Minutes since work last started. A night shift wraps past midnight.
	const since = (minute - from + DAY) % DAY;
	return {
		minute,
		date,
		shift: dayNumber(date) - dayNumber(planned),
		offset: zoneOffset(ms, place.zone),
		working: from === to || since + length <= (to - from + DAY) % DAY
	};
}

function runs(flags: boolean[], start: number, needed: number): MeetingSpan[] {
	const spans: MeetingSpan[] = [];
	let from = -1;
	for (let i = 0; i <= flags.length; i++) {
		if (flags[i] && from < 0) from = i;
		if (!flags[i] && from >= 0) {
			if ((i - from) * STEP >= needed) spans.push({ start: start + from * STEP * MINUTE, end: start + i * STEP * MINUTE });
			from = -1;
		}
	}
	return spans;
}

/** Plan one date on the first place's calendar. Clock changes there make the day 23 or 25 hours long. */
export function planMeeting(date: string, places: MeetingPlace[], length: number): MeetingDay {
	const day = parseISODate(date);
	if (!day || day.y < 2000 || day.y > 2100) throw new ToolError('Choose a date from 2000 to 2100.');
	// The page offers nothing outside these limits.
	const lengths = Number.isInteger(length) && length >= STEP && length <= 480 && length % STEP === 0;
	if (places.length < MIN_PLACES || places.length > MAX_PLACES || !lengths || !places.every(({ zone }) => isValidZone(zone)))
		throw new ToolError('Choose an option from the list.');
	const base = places[0]!.zone;
	const start = midnight(day, base);
	const end = midnight(addDays(day, 1), base);
	// Samoa went straight from 29 to 31 December 2011.
	if (end <= start) throw new ToolError(phrase('Clocks skipped this whole date in {zone}. Choose another.', { zone: base }));

	// Look past midnight too, so a meeting may finish on the next date.
	const steps = Math.round((end - start) / MINUTE / STEP);
	const extra = length / STEP - 1;
	const at = Array.from({ length: steps + extra }, (_, i) => start + i * STEP * MINUTE);
	const working = places.map((place) => at.map((ms) => localTime(ms, place, day).working));
	const everyone = at.map((_, i) => working.every((flags) => flags[i]));

	// Count places at work for the whole meeting, not at any moment of it.
	const counts = at.slice(0, steps).map((_, i) => working.filter((flags) => flags.slice(i, i + extra + 1).every(Boolean)).length);
	const count = Math.max(...counts);
	const starts = runs(counts.map((n) => n === count), start, STEP).map((span) => ({ start: span.start, end: span.end - STEP * MINUTE }));

	const changes = places.flatMap(({ zone }, index) => {
		const i = at.slice(0, steps).findIndex((ms) => zoneOffset(ms, zone) !== zoneOffset(ms - MINUTE, zone));
		return i < 0 ? [] : [{ index, at: at[i]!, before: zoneOffset(at[i]! - MINUTE, zone), after: zoneOffset(at[i]!, zone) }];
	});
	const hours = at.slice(0, steps).filter((ms) => ms === start || wallTime(ms, base).minute === 0);
	return { start, end, hours, windows: runs(everyone, start, length), best: { count, starts }, changes };
}

/** "09:05" from minutes since midnight. */
export const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Old names that people still type. Zones keep some of them, and browsers differ on which they report. */
const RENAMED = new Map([
	['Bangalore', 'Bengaluru'], ['Bombay', 'Mumbai'], ['Calcutta', 'Kolkata'], ['Cochin', 'Kochi'], ['Gurgaon', 'Gurugram'], ['Ho Chi Minh', 'Ho Chi Minh City'], ['Katmandu', 'Kathmandu'],
	['Kiev', 'Kyiv'], ['Madras', 'Chennai'], ['Poona', 'Pune'], ['Rangoon', 'Yangon'], ['Saigon', 'Ho Chi Minh City']
]);

/** "Asia/Kolkata" → "Kolkata", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export const zoneCity = (zone: string) => {
	const city = zone.split('/').at(-1)!.replaceAll('_', ' ');
	return RENAMED.get(city) ?? city;
};

/** Large cities that share another city's zone, so aren't zone names themselves. */
export const CITIES: Record<string, string> = Object.fromEntries(
	Object.entries({
		'Asia/Kolkata': 'Ahmedabad, Bengaluru, Chennai, Delhi, Gurugram, Hyderabad, Indore, Jaipur, Kochi, Lucknow, Mumbai, New Delhi, Noida, Pune, Surat',
		'America/New_York': 'Atlanta, Boston, Charlotte, Miami, Orlando, Philadelphia, Pittsburgh, Washington DC',
		'America/Chicago': 'Austin, Dallas, Houston, Minneapolis, Nashville, San Antonio',
		'America/Denver': 'Salt Lake City',
		'America/Los_Angeles': 'Las Vegas, Portland, San Diego, San Francisco, San Jose, Seattle',
		'America/Toronto': 'Montreal, Ottawa',
		'America/Sao_Paulo': 'Brasília, Rio de Janeiro',
		'Europe/London': 'Birmingham, Edinburgh, Glasgow, Leeds, Manchester',
		'Europe/Berlin': 'Cologne, Frankfurt, Hamburg, Munich, Stuttgart',
		'Europe/Zurich': 'Basel, Geneva',
		'Europe/Paris': 'Lyon, Marseille',
		'Europe/Madrid': 'Barcelona',
		'Europe/Rome': 'Milan, Naples',
		'Europe/Amsterdam': 'Rotterdam, The Hague',
		'Europe/Moscow': 'Saint Petersburg',
		'Asia/Dubai': 'Abu Dhabi, Sharjah',
		'Asia/Riyadh': 'Jeddah',
		'Asia/Qatar': 'Doha',
		'Asia/Jerusalem': 'Tel Aviv',
		'Asia/Karachi': 'Islamabad, Lahore',
		'Asia/Shanghai': 'Beijing, Guangzhou, Shenzhen',
		'Asia/Tokyo': 'Kyoto, Osaka',
		'Australia/Sydney': 'Canberra',
		'Pacific/Auckland': 'Wellington',
		'Africa/Johannesburg': 'Cape Town, Durban, Pretoria',
		'Africa/Lagos': 'Abuja'
	}).flatMap(([zone, names]) => names.split(', ').map((name) => [name, zone]))
);

/** "EST" is also a zone that never changes its clocks. People who type it mean New York. */
const ABBREVIATIONS = new Map(
	Object.entries({
		'America/New_York': 'ET EST EDT', 'America/Chicago': 'CT CST CDT', 'America/Denver': 'MT MST MDT', 'America/Los_Angeles': 'PT PST PDT', 'Asia/Kolkata': 'IST',
		'Europe/London': 'BST UK', 'Europe/Paris': 'CET CEST', 'Asia/Dubai': 'UAE', 'Asia/Singapore': 'SGT', 'Asia/Tokyo': 'JST', 'Australia/Sydney': 'AEST AEDT'
	}).flatMap(([zone, names]) => names.split(' ').map((name): [string, string] => [name.toLowerCase(), zone]))
);

const plain = (text: string) => text.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[\s_]+/g, ' ').trim();

/** What someone typed as a place: a city, a zone name or a common abbreviation. */
export function findZone(text: string, zones: readonly string[]): { name: string; zone: string } | null {
	const typed = plain(text);
	if (!typed) return null;
	const short = ABBREVIATIONS.get(typed);
	if (short) return { name: zoneCity(short), zone: short };
	const name = plain([...RENAMED].find(([old]) => plain(old) === typed)?.[1] ?? typed);
	const city = Object.keys(CITIES).find((c) => plain(c) === name);
	if (city) return { name: city, zone: CITIES[city]! };
	const zone = zones.find((z) => plain(z) === typed) ?? zones.find((z) => plain(zoneCity(z)) === name);
	if (zone) return { name: zoneCity(zone), zone };
	const exact = text.trim();
	return /[/]|^UTC$|^GMT$/i.test(exact) && isValidZone(exact) ? { name: zoneCity(exact), zone: exact } : null;
}
