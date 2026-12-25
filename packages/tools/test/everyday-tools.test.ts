import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { parseISODate } from '../src/lib/dates';
import { coveredArea, paintPlan, shown, tilePlan, type Rectangle } from '../src/lib/covering';
import { blankSignature, makeSignature, sampleSignature, webAddress, type SignatureDetails, type SignaturePart } from '../src/lib/email-signature';
import { STATES } from '../src/lib/invoice';
import { allUp, keyboardLayout, keyDown, keyName, keyUp, layoutCodes, nothingSeen, stuckKeys } from '../src/lib/keyboard';
import { areaText, convertLand, editable, FIXED_UNITS, LAND_PLACES, landPlace } from '../src/lib/land';
import { timeZones } from '../src/lib/datetime';
import { CITIES, clock, findZone, localTime, planMeeting, zoneCity, type MeetingPlace } from '../src/lib/meeting';
import { decimal } from '../src/lib/rational';
import { SCREEN_PATTERNS, stepPattern, touchedCells, touchGrid } from '../src/lib/screen-test';

describe('land area', () => {
	const convert = (place: string, amount: string, from: string, to: string, sizes?: Record<string, string>) =>
		convertLand(landPlace(place), amount, from, sizes).find((row) => row.id === to)!.value;

	it('keeps the two Uttar Pradesh bighas about four times apart', () => {
		expect(convert('up', '1', 'bigha', 'acre')).toBeCloseTo(0.625, 12);
		expect(convert('up-west', '1', 'bigha', 'acre')).toBeCloseTo(0.15625, 12);
		expect(convert('up', '1', 'acre', 'bigha')).toBeCloseTo(1.6, 12);
		expect(convert('up', '20', 'biswa', 'bigha')).toBeCloseTo(1, 12);
	});

	it.each([
		['as', 'bigha', 'katha', 5],
		['as', 'bigha', 'lessa', 100],
		['br', 'bigha', 'katha', 20],
		['br-champaran', 'katha', 'cent', 7.5],
		['br-saran', 'acre', 'katha', 25],
		['wb', 'katha', 'chatak', 16],
		['hr', 'acre', 'kanal', 8],
		['hr', 'kanal', 'sqyd', 605],
		['hr', 'acre', 'bigha', 4.8],
		['pb-small', 'marla', 'sqft', 225],
		['jk', 'marla', 'sarsai', 9],
		['hp', 'acre', 'bigha', 5],
		['rj-kachha', 'acre', 'bigha', 2.5],
		['gj', 'bigha', 'guntha', 16],
		['gj-south', 'bigha', 'guntha', 22],
		['or', 'acre', 'guntha', 25],
		['or-khordha', 'acre', 'guntha', 55],
		['tr', 'kani', 'ganda', 20],
		['uk', 'nali', 'mutthi', 16],
		['kl', 'acre', 'cent', 100]
	])('%s: 1 %s is the usual number of %s', (place, from, to, expected) => {
		expect(convert(place, '1', from, to)).toBeCloseTo(expected, 9);
	});

	it('shows no more digits than a survey has, but never a small area as zero', () => {
		expect([27_225, 4046.8564224, 107_639.1042, 435.6, 10.76391, 0.3305785124, 0.625].map(areaText)).toEqual(['27,225', '4,046.86', '1,07,639.1', '435.6', '10.7639', '0.330579', '0.625']);
		expect(areaText(0.0000229568)).toBe('0.0000229568');
	});

	it('uses exact metric definitions', () => {
		expect(convert('kl', '1', 'hectare', 'sqm')).toBeCloseTo(10_000, 9);
		expect(convert('kl', '1', 'acre', 'sqm')).toBeCloseTo(4046.8564224, 9);
	});

	it('follows an edited size, including the smaller units, and leaves the listed size alone', () => {
		expect(convert('up', '1', 'biswa', 'sqft', { bigha: '6000' })).toBe(300);
		expect(convert('up', '1', 'biswa', 'sqft')).toBe(1361.25);
		// Only a unit's own size can be edited: not a fixed share of another, and not an acre.
		expect(convert('up', '1', 'biswa', 'sqft', { biswa: '1', acre: '1' })).toBe(1361.25);
		expect(convert('other', '2', 'local', 'acre', { local: '43560' })).toBe(2);
	});

	it('names what is missing or impossible instead of guessing', () => {
		for (const bad of ['', '0', '-1', '1,5', '1e3', 'two', '1.1234567'])
			expect(() => convert('up', bad, 'bigha', 'acre'), bad).toThrow(ToolError);
		expect(() => convert('other', '1', 'local', 'acre')).toThrow(/Square feet in one Local unit/);
		expect(() => convert('up', '1', 'bigha', 'acre', { bigha: '0' })).toThrow(/Bigha: enter a number above zero/);
		expect(() => convert('up', '1', 'kanal', 'acre')).toThrow(ToolError);
		expect(() => landPlace('atlantis')).toThrow(ToolError);
	});

	it('lists every place once, with a translated state name and no unit twice', () => {
		const states = new Set(STATES.map((s) => s.name));
		expect(new Set(LAND_PLACES.map((p) => p.id)).size).toBe(LAND_PLACES.length);
		for (const place of LAND_PLACES) {
			const shared = LAND_PLACES.filter((p) => p.state === place.state);
			// A state with several sizes must say which is which, except where only an unusual one needs naming.
			if (shared.length > 2) expect(place.place, place.id).toBeTruthy();
			if (place.id !== 'other') expect(states, place.state).toContain(place.state);
			const ids = [...place.units, ...FIXED_UNITS].map((u) => u.id);
			expect(new Set(ids).size, place.id).toBe(ids.length);
			for (const unit of editable(place)) if (place.id !== 'other') expect(unit.source, `${place.id} ${unit.id}`).toBeTruthy();
		}
	});
});

describe('paint and tiles', () => {
	const box = (width: string, height: string, count = '1'): Rectangle => ({ width, height, count });
	const room = [box('4', '3', '2'), box('3.5', '3', '2')];
	const paint = { coats: '2', coverage: '10', extra: '10', can: '4', price: '1200' };
	const tiles = { width: '30', height: '30', unit: 'cm', extra: '10', perBox: '10', price: '450' } as const;

	it('takes doors and windows off and rounds up to whole cans', () => {
		const areas = coveredArea(room, [box('0.9', '2.1'), box('1.2', '1.2', '2')]);
		expect([areas.gross, areas.openings, areas.net].map(shown)).toEqual(['45', '4.77', '40.23']);
		const plan = paintPlan(areas, paint);
		// 40.23 × 2 ÷ 10 × 1.1 = 8.8506 litres
		expect(decimal(plan.needed, 4)).toBe('8.8506');
		expect(plan.cans).toBe(3n);
		expect(shown(plan.bought)).toBe('12');
		expect(shown(plan.cost!)).toBe('3600');
	});

	it('does not buy an extra can or box when the amount is exact', () => {
		// 0.1 + 0.2 metres would be 0.30000000000000004 in floating point.
		const areas = coveredArea([box('0.1', '1'), box('0.2', '1')], []);
		expect(paintPlan(areas, { ...paint, coats: '1', coverage: '0.3', extra: '0', can: '1' }).cans).toBe(1n);
		const floor = coveredArea([box('3', '3')], []);
		expect(tilePlan(floor, 'm', { ...tiles, extra: '0' })).toMatchObject({ minimum: 100n, tiles: 100n, boxes: 10n, spare: 0n });
		expect(tilePlan(floor, 'm', tiles)).toMatchObject({ minimum: 100n, tiles: 110n, boxes: 11n });
	});

	it('mixes feet with centimetre, millimetre and inch tiles', () => {
		const floor = coveredArea([box('10', '10')], []);
		expect(tilePlan(floor, 'ft', { ...tiles, width: '12', height: '12', unit: 'in', extra: '0' }).tiles).toBe(100n);
		// 10 ft = 304.8 cm, so 30 cm tiles need 9.290304 m² ÷ 0.09 m² = 103.2
		expect(tilePlan(floor, 'ft', { ...tiles, extra: '0' }).tiles).toBe(104n);
		expect(tilePlan(floor, 'ft', { ...tiles, width: '300', height: '300', unit: 'mm', extra: '0' }).tiles).toBe(104n);
	});

	it('leaves the cost out until there is a price', () => {
		const areas = coveredArea(room, []);
		expect(paintPlan(areas, { ...paint, price: ' ' }).cost).toBeNull();
		expect(tilePlan(areas, 'm', { ...tiles, price: '' }).cost).toBeNull();
	});

	it('refuses impossible rooms, sizes and quantities', () => {
		expect(() => coveredArea([], [])).toThrow(/at least one/);
		expect(() => coveredArea([box('1', '2')], [box('2', '1')])).toThrow(/doors and windows/);
		expect(() => coveredArea([box('1', '2', '1.5')], [])).toThrow(/Wall or floor 1, How many this size/);
		expect(() => coveredArea([box('0', '2')], [])).toThrow(/Wall or floor 1, Width: enter a number above zero/);
		expect(() => coveredArea(Array(31).fill(box('1', '1')), [])).toThrow(/30/);
		const areas = coveredArea(room, []);
		for (const bad of [{ coats: '0' }, { coats: '21' }, { coverage: '0' }, { extra: '101' }, { extra: '-1' }, { can: '' }, { price: '-2' }])
			expect(() => paintPlan(areas, { ...paint, ...bad }), JSON.stringify(bad)).toThrow(ToolError);
		for (const bad of [{ width: '0' }, { perBox: '0' }, { perBox: '2.5' }]) expect(() => tilePlan(areas, 'm', { ...tiles, ...bad })).toThrow(ToolError);
		expect(() => tilePlan(areas, 'm', { ...tiles, width: '0.001', height: '0.001', unit: 'mm' })).toThrow(/10 million/);
	});

	it('never shows a real amount as zero', () => {
		expect(shown(coveredArea([box('0.01', '0.01')], []).net)).toBe('<0.01');
	});
});

describe('meeting times', () => {
	const place = (zone: string, from = '09:00', to = '17:00') => ({ name: zoneCity(zone), zone, from, to });
	const ny = place('America/New_York');
	const london = place('Europe/London');
	const delhi = place('Asia/Kolkata');
	/** Each window as the clock in the first place shows it. */
	const windows = (date: string, places: MeetingPlace[], length = 30) =>
		planMeeting(date, places, length).windows.map(({ start, end }) => [start, end].map((ms) => clock(localTime(ms, places[0]!, parseISODate(date)!).minute)).join('–'));

	it('moves the overlap when only one side has changed its clocks', () => {
		// Usually five hours apart, four for a few weeks in spring and one week in autumn.
		expect(windows('2026-02-10', [london, ny])).toEqual(['14:00–17:00']);
		expect(windows('2026-03-17', [london, ny])).toEqual(['13:00–17:00']);
		expect(windows('2026-04-14', [london, ny])).toEqual(['14:00–17:00']);
		expect(windows('2026-10-27', [london, ny])).toEqual(['13:00–17:00']);
	});

	it('has 23 or 25 hours on the first place’s own changeover, and names the change', () => {
		const spring = planMeeting('2026-03-08', [ny, delhi], 30);
		expect(spring.hours).toHaveLength(23);
		expect(spring.hours.map((ms) => clock(localTime(ms, ny, { y: 2026, m: 3, d: 8 }).minute)).slice(0, 4)).toEqual(['00:00', '01:00', '03:00', '04:00']);
		expect(spring.changes).toEqual([{ index: 0, at: Date.parse('2026-03-08T07:00:00Z'), before: -5 * 3_600_000, after: -4 * 3_600_000 }]);
		const autumn = planMeeting('2026-11-01', [ny, delhi], 30);
		expect(autumn.hours).toHaveLength(25);
		expect(autumn.hours.map((ms) => clock(localTime(ms, ny, { y: 2026, m: 11, d: 1 }).minute)).slice(0, 4)).toEqual(['00:00', '01:00', '01:00', '02:00']);
		// Someone else's clocks changing doesn't alter the length of the first place's day.
		const other = planMeeting('2026-03-08', [delhi, ny], 30);
		expect(other.hours).toHaveLength(24);
		expect(other.changes.map((c) => c.index)).toEqual([1]);
	});

	it('starts late on days whose midnight does not exist, and refuses a date that never happened', () => {
		// Cairo moves its clocks at midnight, so this Friday begins at 01:00.
		const cairo = planMeeting('2026-04-24', [place('Africa/Cairo'), london], 30);
		expect(clock(localTime(cairo.start, place('Africa/Cairo'), { y: 2026, m: 4, d: 24 }).minute)).toBe('01:00');
		expect(cairo.hours).toHaveLength(23);
		expect(() => planMeeting('2011-12-30', [place('Pacific/Apia'), london], 30)).toThrow(/skipped/);
	});

	it('reports the local date on either side of the planned one', () => {
		const planned = { y: 2026, m: 7, d: 1 };
		const noon = planMeeting('2026-07-01', [ny, place('Pacific/Auckland'), place('Pacific/Honolulu')], 30).start;
		expect(localTime(noon, place('Pacific/Auckland'), planned)).toMatchObject({ shift: 0, minute: 16 * 60 });
		expect(localTime(noon + 9 * 3_600_000, place('Pacific/Auckland'), planned)).toMatchObject({ shift: 1, date: { y: 2026, m: 7, d: 2 }, minute: 60 });
		expect(localTime(noon, place('Pacific/Honolulu'), planned)).toMatchObject({ shift: -1, date: { y: 2026, m: 6, d: 30 } });
	});

	it('handles offsets of 30 and 45 minutes to the quarter hour', () => {
		expect(windows('2026-06-10', [place('Asia/Kathmandu'), delhi])).toEqual(['09:15–17:00']);
		expect(windows('2026-06-10', [place('Asia/Kathmandu'), delhi], 480)).toEqual([]);
	});

	it('wraps a night shift, and treats equal hours as all day', () => {
		expect(windows('2026-06-10', [delhi, place('Asia/Kolkata', '22:00', '10:00')])).toEqual(['09:00–10:00']);
		expect(windows('2026-06-10', [delhi, place('Asia/Kolkata', '00:00', '00:00')])).toEqual(['09:00–17:00']);
		// Half past eleven at night there, so the meeting runs past midnight.
		expect(localTime(Date.parse('2026-01-15T04:30:00Z'), place('America/New_York', '00:00', '00:00'), { y: 2026, m: 1, d: 15 }, 60).working).toBe(true);
	});

	it('lets a meeting that starts on the date end on the next', () => {
		const late = place('Asia/Kolkata', '20:00', '02:00');
		expect(windows('2026-06-10', [late, late], 120)).toEqual(['00:00–02:00', '20:00–01:45']);
	});

	it('says how many can come when no time suits everyone', () => {
		const day = planMeeting('2026-06-10', [london, delhi, ny], 60);
		expect(day.windows).toEqual([]);
		expect(day.best.count).toBe(2);
		// Delhi finishes at 11:30 UTC, London at 16:00 and New York starts at 13:00.
		expect(day.best.starts.map(({ start, end }) => [start, end].map((ms) => new Date(ms).toISOString().slice(11, 16)))).toEqual([
			['08:00', '10:30'],
			['13:00', '15:00']
		]);
		const nobody = planMeeting('2026-06-10', [place('Asia/Kolkata', '09:00', '10:00'), place('Asia/Kolkata', '11:00', '12:00')], 120);
		expect(nobody.best.count).toBe(0);
	});

	it('refuses hours, dates, lengths and zones it cannot plan', () => {
		for (const bad of ['', '2026-02-30', '1999-12-31', '2101-01-01']) expect(() => planMeeting(bad, [ny, delhi], 30), bad).toThrow(ToolError);
		for (const bad of [0, 20, 495]) expect(() => planMeeting('2026-06-10', [ny, delhi], bad)).toThrow(ToolError);
		expect(() => planMeeting('2026-06-10', [ny], 30)).toThrow(ToolError);
		expect(() => planMeeting('2026-06-10', [ny, place('Mars/Olympus')], 30)).toThrow(ToolError);
		for (const bad of ['', '9:00', '24:00', '09:60']) expect(() => planMeeting('2026-06-10', [ny, place('Asia/Kolkata', bad)], 30), bad).toThrow(/Kolkata/);
		expect(zoneCity('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
		expect(zoneCity('Asia/Calcutta')).toBe('Kolkata');
	});

	it('finds places by city, zone name or abbreviation', () => {
		const zones = timeZones();
		const find = (text: string) => findZone(text, zones);
		expect(find(' mumbai ')).toEqual({ name: 'Mumbai', zone: 'Asia/Kolkata' });
		expect(find('new york')).toEqual({ name: 'New York', zone: 'America/New_York' });
		expect(find('america/new_york')?.zone).toBe('America/New_York');
		expect(find('Brasilia')?.name).toBe('Brasília');
		// The zone called EST has no summer time, which isn't what people mean.
		expect(find('EST')).toEqual({ name: 'New York', zone: 'America/New_York' });
		expect(find('IST')?.name).toBe('Kolkata');
		expect(find('kolkata')?.name).toBe('Kolkata');
		expect(find('Asia/Calcutta')?.name).toBe('Kolkata');
		for (const [typed, name] of [['New Delhi', 'New Delhi'], ['bangalore', 'Bengaluru'], ['Bombay', 'Mumbai'], ['Calcutta', 'Kolkata'], ['Madras', 'Chennai'], ['Kiev', 'Kyiv']]) expect(find(typed!)?.name, typed).toBe(name);
		// Browsers report this zone by either name.
		for (const zone of ['Asia/Saigon', 'Asia/Ho_Chi_Minh']) expect(findZone('Saigon', [zone])).toEqual({ name: 'Ho Chi Minh City', zone });
		expect(find('UTC')?.zone).toBe('UTC');
		for (const bad of ['', '  ', 'Atlantis', '+05:30', 'constructor', 'Asia/Nowhere']) expect(find(bad), bad).toBeNull();
		for (const zone of new Set(Object.values(CITIES))) expect(() => new Intl.DateTimeFormat('en', { timeZone: zone }), zone).not.toThrow();
	});
});

describe('email signatures', () => {
	const make = (changes: Partial<SignatureDetails> = {}) => makeSignature({ ...sampleSignature(), ...changes });
	/** Every element in a preview, and all its text. */
	const elements = (part: SignaturePart): Exclude<SignaturePart, string>[] => (typeof part === 'string' ? [] : [part, ...part.inside.flatMap(elements)]);
	const words = (part: SignaturePart): string => (typeof part === 'string' ? part : part.inside.map(words).join(''));

	it('uses only tables and inline styles, and never puts the logo in the preview', () => {
		const { html, preview, text } = make();
		expect(html).not.toMatch(/<style|class=|<svg|flex|grid|<script/i);
		expect(html).toContain('<img src="https://example.com/logo.png" alt="Example Studio" width="96"');
		expect(html).toContain('href="tel:+919876543210"');
		expect(html).toContain('href="mailto:asha@example.com"');
		const shown = elements(preview);
		expect(shown.map((e) => e.tag)).not.toContain('img');
		expect(JSON.stringify(shown)).not.toContain('logo.png');
		expect(words(shown.find((e) => e.tag === 'div')!)).toBe('Example Studio');
		// Apart from the logo, people see exactly what they copy.
		expect(html.replace(/<img[^>]*>/, '').match(/<[a-z]+/g)).toEqual(shown.filter((e) => e.tag !== 'div').map((e) => `<${e.tag}`));
		expect(text.split('\n')).toEqual([
			'Asha Rao', 'Head of Design, Example Studio', '+91 98765 43210', 'asha@example.com', 'example.com', '12 Lake Road, Pune 411001',
			'LinkedIn: https://www.linkedin.com/in/example'
		]);
	});

	it('links a phone number only when it would call the right one', () => {
		const link = (phone: string) => /href="tel:([^"]*)"/.exec(make({ phone }).html)?.[1] ?? null;
		expect(link('+91 98765-43210')).toBe('+919876543210');
		expect(link('(080) 2345 6789')).toBe('08023456789');
		expect(link('+44 (0)20 7946 0958')).toBe('+442079460958');
		for (const phone of ['+91-(0)80-2222 3333', '+91 (080) 2222 3333']) expect(link(phone), phone).toBe('+918022223333');
		// Here the short last group is part of the number.
		expect(link('+33 1 23 45 67 89')).toBe('+33123456789');
		expect(link('+49 30 123456-78')).toBe('+493012345678');
		expect(link('9876 5432 10')).toBe('9876543210');
		// Without an area code too, a few more digits are more lines.
		const lines = ['+91 80 2222 3333-34', '080-2222 3330-3335', '080 2222 3333-34-35', '2222 3333-34', '2222-3333-34-35', '+91 2222 3333-34', '6666 1234-35', '236 1234-35'];
		for (const phone of [...lines, '98765 43210 / 98765 43211', '98765 43210 98765 43211', '+91 80 2345 6789 ext. 12', 'Ask Asha', '100'])
			expect([link(phone), make({ phone }).text.includes(phone)], phone).toEqual([null, true]);
		expect(make({ email: 'a?b&c%d@example.com' }).html).toContain('href="mailto:a%3Fb%26c%25d@example.com"');
	});

	it('shows markup and quotes as text in every field', () => {
		const attack = '"><img src=x onerror=alert(1)>\'';
		const { html, preview } = make({ name: attack, role: attack, company: attack, address: attack, note: attack, phone: attack, links: [{ label: attack, url: 'https://example.com/?a="onclick=x' }] });
		expect(html).not.toContain('<img src=x');
		expect(html.match(/onerror=/g)?.length).toBe(html.match(/&#60;img src=x onerror=/g)?.length);
		expect(html).not.toMatch(/"onclick/);
		expect(new Set(elements(preview).map((e) => e.tag))).toEqual(new Set(['table', 'tr', 'td', 'div', 'a']));
		expect(new Set(elements(preview).flatMap((e) => Object.keys(e.attrs)))).toEqual(new Set(['role', 'dir', 'cellpadding', 'cellspacing', 'border', 'style', 'valign', 'href', 'target']));
	});

	it('refuses addresses that run code, carry a login or point at this device', () => {
		for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https://user:pw@example.com', 'nowhere', 'https://exa mple.com', ''])
			expect(() => webAddress(url, 'Website'), url).toThrow(/Website/);
		expect(webAddress('example.com/a?b=1', 'Website')).toBe('https://example.com/a?b=1');
		expect(webAddress('example.com:8443', 'Website')).toBe('https://example.com:8443/');
		for (const logo of ['data:image/png;base64,AAAA', 'file:///Users/me/logo.png', 'C:\\logo.png', '/home/me/logo.png']) expect(() => make({ logo }), logo).toThrow(/only on your device/);
		expect(() => make({ logo: 'http://example.com/logo.png' })).toThrow(/https/);
		for (const logo of ['https://192.168.1.4/logo.png', 'https://nas.local/logo.png']) expect(() => make({ logo }), logo).toThrow(/own network/);
	});

	it('runs right to left only for a name that does', () => {
		const { html } = make({ name: 'سارة علي', role: 'مهندسة' });
		expect(html).toMatch(/^<table role="presentation" dir="rtl"/);
		expect(html).toContain('style="padding-left:16px;"><img');
		expect(html).toContain('style="padding-right:16px;border-right:2px solid');
		// A phone number would otherwise be shown back to front.
		expect(html).toMatch(/<span dir="ltr"><a href="tel:\+919876543210"[^>]*>\+91 98765 43210<\/a><\/span>/);
		expect(make().html).toMatch(/^<table role="presentation" dir="ltr"/);
		expect(make({ name: '1. Asha (سارة)' }).html).not.toContain('rtl');
	});

	it('puts the logo beside the text or above it', () => {
		const cells = (layout: SignatureDetails['layout']) => elements(make({ layout }).preview)[0]!.inside.map((tr) => elements(tr)[0]!.inside.length);
		expect(cells('side')).toEqual([2]);
		expect(cells('stacked')).toEqual([1, 1]);
	});

	it('leaves out empty lines and works with only a name', () => {
		const { html, text } = makeSignature({ ...blankSignature(), name: ' Asha ' });
		expect(text).toBe('Asha');
		expect(html.match(/<tr>/g)).toHaveLength(1);
		expect(make({ note: 'One\n\nTwo' }).text).toMatch(/example\n\nOne\nTwo$/);
	});

	it('gives each style once, because Outlook doesn’t always keep the last', () => {
		const { html } = makeSignature(sampleSignature());
		for (const [, style] of html.matchAll(/style="([^"]*)"/g)) {
			const names = style!.split(';').filter(Boolean).map((rule) => rule.split(':')[0]);
			expect(new Set(names).size, style).toBe(names.length);
		}
		expect(html).toContain('target="_blank"');
		expect(html).not.toMatch(/href="(?:mailto|tel):[^>]*target/);
	});

	it('checks each field, and whether the accent can be read on white', () => {
		expect(() => make({ name: ' ' })).toThrow(/name/);
		expect(() => make({ email: 'asha@example' })).toThrow(/Email/);
		expect(() => make({ role: 'x'.repeat(121) })).toThrow(/Job title: use up to 120/);
		expect(() => make({ accent: 'red' })).toThrow(/Main colour/);
		expect(() => make({ logoWidth: 401 })).toThrow(/Logo width/);
		expect(() => make({ links: Array(7).fill({ label: 'A', url: 'example.com' }) })).toThrow(/Limit reached: 6/);
		expect(() => make({ links: [{ label: '', url: 'example.com' }] })).toThrow(/Link 1/);
		// A half-filled extra row is ignored only when it is empty.
		expect(make({ links: [{ label: ' ', url: '' }] }).html).not.toContain('LinkedIn');
		expect(make().readable).toBe(true);
		expect(make({ accent: '#ffcc00' }).readable).toBe(false);
	});
});

describe('keyboard tester', () => {
	it('has the standard number of keys for each shape and size', () => {
		const count = (...args: Parameters<typeof keyboardLayout>) => layoutCodes(keyboardLayout(...args)).length;
		expect(count('full', 'ansi', 'pc')).toBe(104);
		expect(count('full', 'iso', 'pc')).toBe(105);
		expect(count('compact', 'ansi', 'pc')).toBe(87);
		for (const labels of ['pc', 'mac'] as const)
			for (const shape of ['ansi', 'iso'] as const)
				for (const size of ['full', 'compact', 'laptop'] as const) {
					const codes = layoutCodes(keyboardLayout(size, shape, labels));
					expect(new Set(codes).size, `${size} ${shape} ${labels}`).toBe(codes.length);
				}
	});

	it('names both sides and the number pad for people who cannot see the drawing', () => {
		const name = (code: string, labels: 'pc' | 'mac' = 'pc') => renderMessage(keyName(code, labels));
		expect(name('ShiftLeft')).toBe('Left Shift');
		expect(name('MetaRight', 'mac')).toBe('Right command');
		expect(name('NumpadEnter')).toBe('Number pad Enter');
		expect(name('Numpad7')).toBe('Number pad 7');
		expect(name('ArrowLeft')).toBe('Left arrow');
		// Punctuation alone may not be read aloud.
		expect(name('BracketLeft')).toBe('[ (BracketLeft)');
		expect(name('KeyA')).toBe('A');
		expect(name('AudioVolumeUp')).toBe('AudioVolumeUp');
	});

	it('remembers the most keys down at once and what was pressed', () => {
		let seen = nothingSeen;
		for (const code of ['KeyA', 'KeyS', 'KeyD', 'KeyD']) seen = keyDown(seen, code, 0);
		seen = keyUp(seen, 'KeyS');
		seen = keyDown(seen, 'KeyF', 1);
		expect(seen.most).toBe(3);
		expect([...seen.held.keys()]).toEqual(['KeyA', 'KeyD', 'KeyF']);
		expect([...allUp(seen).held]).toEqual([]);
		expect([...allUp(seen).tested]).toEqual(['KeyA', 'KeyS', 'KeyD', 'KeyF']);
		expect(nothingSeen.tested.size).toBe(0);
	});

	it('does not invent stuck keys from how Macs and Windows report them', () => {
		let seen = keyDown(keyDown(nothingSeen, 'MetaLeft', 0), 'KeyC', 0);
		seen = keyDown(seen, 'ShiftLeft', 0);
		// Command goes up; macOS never says that C did.
		seen = keyUp(seen, 'MetaLeft');
		expect([...seen.held.keys()]).toEqual(['ShiftLeft']);
		expect(keyDown(nothingSeen, 'CapsLock', 0).held.size).toBe(0);
		expect(keyUp(nothingSeen, 'PrintScreen').tested.has('PrintScreen')).toBe(true);
	});

	it('flags a key only after it stays down for a while', () => {
		const seen = keyDown(keyDown(nothingSeen, 'KeyA', 1000), 'KeyB', 4000);
		expect(stuckKeys(seen, 5999)).toEqual([]);
		expect(stuckKeys(seen, 6000)).toEqual(['KeyA']);
	});
});

describe('screen test', () => {
	it('changes at most twice a second, however fast keys repeat', () => {
		let index = 0;
		let changed = -Infinity;
		let changes = 0;
		for (let now = 0; now < 1000; now += 16) {
			const next = stepPattern(index, 1, now, changed);
			if (next === index) continue;
			index = next;
			changed = now;
			changes++;
		}
		expect(changes).toBe(2);
		expect(stepPattern(0, -1, 0, -Infinity)).toBe(SCREEN_PATTERNS.length - 1);
		expect(stepPattern(SCREEN_PATTERNS.length - 1, 1, 0, -Infinity)).toBe(0);
	});

	it('has only still colours and gradients, with no stripes', () => {
		for (const p of SCREEN_PATTERNS) expect(p.background, p.id).toMatch(/^(?:#[0-9a-f]{3,6}|linear-gradient\(90deg, #000, #[0-9a-f]{3}\))$/);
	});

	it('marks every square a fast swipe crosses, and stays inside the grid', () => {
		const grid = touchGrid(560, 280);
		expect(grid).toEqual({ columns: 10, rows: 5 });
		expect(touchedCells(grid, 560, 280, [1, 1], [559, 1])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(touchedCells(grid, 560, 280, [-40, -40], [-40, -40])).toEqual([0]);
		expect(touchedCells(grid, 560, 280, [900, 900], [900, 900])).toEqual([49]);
		expect(touchGrid(10, 10)).toEqual({ columns: 1, rows: 1 });
		expect(touchGrid(100_000, 10)).toEqual({ columns: 60, rows: 1 });
	});
});
