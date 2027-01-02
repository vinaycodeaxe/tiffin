/**
 * What any website can read without asking. Nothing here needs a permission, and nothing leaves the page. A browser that
 * doesn't answer a question, or answers with an error, counts as one that keeps it to itself.
 */
import { uiLabel, type UiMessage } from '@tiffin/core';

export interface Trait {
	label: UiMessage;
	/** Empty if the browser doesn't say. Most answers come at once, voices in Chrome after more than a second. */
	value: Promise<string>;
	/** The same for weeks and in a private window. */
	isSteady: boolean;
}
export interface TraitGroup {
	title: UiMessage;
	/** What it gives away. */
	tells: UiMessage;
	traits: Trait[];
}

/** Interfaces that only some browsers have. */
interface Extras {
	deviceMemory?: number;
	globalPrivacyControl?: boolean;
	connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean };
	getBattery?: () => Promise<{ level: number; charging: boolean }>;
	keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> };
	userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<Record<string, string>> };
}
const extras = () => navigator as Navigator & Extras;

/** An answer, or nothing when the browser has none in time. */
async function ask(question: () => unknown, seconds: number): Promise<string> {
	try {
		const late = new Promise((done) => setTimeout(() => done(''), seconds * 1000));
		const answer = await Promise.race([question(), late]);
		return answer === undefined || answer === null || answer === '' ? '' : String(answer);
	} catch {
		return '';
	}
}
const codeOf = async (data: BufferSource | string) => {
	const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return [...hash.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** The row that shows the drawing, too. */
export const PICTURE = uiLabel('Code of a picture');

// ── What the device draws and calculates ───────────────────────────────────

/** Letters, an emoji and overlapping colours: chips, drivers and fonts smooth their edges each in its own way. */
export function drawing(): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	[canvas.width, canvas.height] = [300, 80];
	const draw = canvas.getContext('2d')!;
	draw.fillStyle = '#fff7d6';
	draw.fillRect(0, 0, 300, 80);
	draw.globalCompositeOperation = 'multiply';
	for (const [colour, x] of [
		['#f5a', 40],
		['#5cf', 70],
		['#fc3', 100]
	] as const) {
		draw.fillStyle = colour;
		draw.beginPath();
		draw.arc(x, 40, 28, 0, 7);
		draw.fill();
	}
	draw.globalCompositeOperation = 'source-over';
	draw.fillStyle = '#124';
	draw.font = '18px Arial, sans-serif';
	draw.fillText('Ég Wağ नमस्ते 🍱', 140.3, 32.7);
	draw.font = 'italic 15px Georgia, serif';
	draw.fillText('fi 0O1l — 7½°', 140.6, 60.2);
	return canvas;
}
async function pictureCode() {
	const { data } = drawing().getContext('2d')!.getImageData(0, 0, 300, 80);
	return codeOf(data);
}
/** The name of the graphics chip, and what its driver can do. */
function graphics(): { name: string; limits: string } {
	const gl = document.createElement('canvas').getContext('webgl');
	if (!gl) return { name: '', limits: '' };
	const info = gl.getExtension('WEBGL_debug_renderer_info');
	const limits = [
		gl.MAX_TEXTURE_SIZE,
		gl.MAX_VERTEX_ATTRIBS,
		gl.MAX_VARYING_VECTORS,
		gl.MAX_FRAGMENT_UNIFORM_VECTORS,
		gl.MAX_RENDERBUFFER_SIZE,
		gl.ALIASED_POINT_SIZE_RANGE
	].map((name) => String(gl.getParameter(name)));
	const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
	const all = [...limits, ...(gl.getSupportedExtensions() ?? [])].join();
	gl.getExtension('WEBGL_lose_context')?.loseContext();
	return { name, limits: all };
}
/** A short tone that's never heard: processors round its numbers differently. */
async function soundCode() {
	const sound = new OfflineAudioContext(1, 5000, 44_100);
	const tone = new OscillatorNode(sound, { type: 'triangle', frequency: 10_000 });
	const press = new DynamicsCompressorNode(sound, { threshold: -50, knee: 40, ratio: 12 });
	tone.connect(press).connect(sound.destination);
	tone.start();
	return codeOf((await sound.startRendering()).getChannelData(0).slice(4000).buffer);
}

/** Fonts that come with a system, with Office or with Adobe's programs, and some for Indian languages. */
const FONTS =
	`Arial|Arial Black|Arial Narrow|Bahnschrift|Baskerville|Book Antiqua|Calibri|Cambria|Candara|Cantarell|Century Gothic|Comic Sans MS|Consolas|Constantia|Corbel|Courier New|DejaVu Sans|Devanagari MT|Didot|Futura|Garamond|Geneva|Georgia|Gill Sans|Helvetica|Helvetica Neue|Impact|Kohinoor Devanagari|Kruti Dev 010|Lato|Leelawadee UI|Liberation Sans|Lucida Grande|Mangal|Menlo|Microsoft YaHei|Minion Pro|Monaco|MS Gothic|Myriad Pro|Nirmala UI|Noto Sans|Noto Sans Devanagari|Optima|Palatino|Roboto|Segoe UI|Segoe UI Variable|SimSun|Source Code Pro|Tahoma|Times New Roman|Trebuchet MS|Ubuntu|Verdana|Wingdings|Yu Gothic`.split(
		'|'
	);
/** Android knows these names, but takes a font of its own for each. */
const ON_ANDROID =
	/^(?:Arial|Baskerville|Courier New|Georgia|Helvetica|Monaco|Palatino|Tahoma|Times New Roman|Verdana)$/;
/** A font that's there gives a text another width than what the browser takes in its place. */
function fonts(): string {
	const draw = document.createElement('canvas').getContext('2d')!;
	const width = (font: string) => {
		draw.font = `60px ${font}`;
		return draw.measureText('mmMwWi1lQ&@').width;
	};
	const bases = ['monospace', 'serif', 'sans-serif'].map((base) => [base, width(base)] as const);
	const isAndroid = /Android/.test(navigator.userAgent);
	return FONTS.filter(
		(name) =>
			!(isAndroid && ON_ANDROID.test(name)) &&
			bases.some(([base, usual]) => Math.abs(width(`"${name}", ${base}`) - usual) > 0.05)
	).join(', ');
}

// ── All of it ──────────────────────────────────────────────────────────────

const media = (query: string) => matchMedia(query).matches;
async function voices() {
	const count = () => speechSynthesis.getVoices().filter((voice) => voice.localService).length;
	if (!count())
		await new Promise((done) =>
			speechSynthesis.addEventListener('voiceschanged', done, { once: true })
		);
	return count();
}
async function model() {
	const data = extras().userAgentData;
	const more = await data?.getHighEntropyValues?.([
		'model',
		'platformVersion',
		'architecture',
		'bitness'
	]);
	return [more?.model, more?.platform, more?.platformVersion, more?.architecture, more?.bitness]
		.filter(Boolean)
		.join(' · ');
}
async function battery() {
	const { level, charging } = (await extras().getBattery?.()) ?? {};
	return level === undefined ? '' : `${Math.round(level * 100)}%${charging ? ' ⚡' : ''}`;
}
async function keyboard() {
	const keys = await extras().keyboard?.getLayoutMap?.();
	return keys
		? ['Q', 'W', 'E', 'R', 'T', 'Y'].map((key) => keys.get(`Key${key}`) ?? '').join('')
		: '';
}
function zone() {
	const minutes = -new Date().getTimezoneOffset();
	const [hours, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60];
	return `${Intl.DateTimeFormat().resolvedOptions().timeZone} (UTC${minutes < 0 ? '−' : '+'}${hours}${rest ? `:${rest}` : ''})`;
}
const connection = () => {
	const { effectiveType, downlink = 0, rtt } = extras().connection ?? {};
	// Chrome never says more than 4g and 10 Mbit/s, however fast it is.
	return [
		effectiveType !== '4g' && effectiveType,
		downlink && `${downlink < 10 ? '' : '≥ '}${downlink} Mbit/s`,
		rtt && `${rtt} ms`
	]
		.filter(Boolean)
		.join(' · ');
};

type Question = [label: UiMessage, question: () => unknown, isSteady?: boolean];
const group = (title: UiMessage, tells: UiMessage, ...questions: Question[]): TraitGroup => ({
	title,
	tells,
	traits: questions.map(([label, question, isSteady = true]) => ({
		label,
		// On a slow phone, a steady answer that comes too late would change the code.
		value: ask(question, isSteady ? 10 : 3),
		isSteady
	}))
});

interface Words {
	yes: string;
	no: string;
	camera: string;
	microphone: string;
}
/** Asks everything. `words` are for answers that aren't texts themselves. */
export function readTraits({ yes, no, camera, microphone }: Words): TraitGroup[] {
	const chip = new Promise<ReturnType<typeof graphics>>((done) => done(graphics())).catch(
		() => null
	);
	const flag = (query: string) => () => (media(query) ? yes : no);
	const devices = async () => {
		const kinds = (await navigator.mediaDevices.enumerateDevices()).map(({ kind }) => kind);
		const found = [
			kinds.includes('videoinput') && camera,
			kinds.includes('audioinput') && microphone
		];
		return found.filter(Boolean).join(', ') || no;
	};
	return [
		group(
			uiLabel('Your device'),
			uiLabel(
				'What kind of device it is, often down to the model, and about how old and expensive.'
			),
			[
				uiLabel('Screen'),
				() => `${screen.width} × ${screen.height} · ${devicePixelRatio}× · ${screen.colorDepth} bit`
			],
			[uiLabel('Graphics chip'), async () => (await chip)?.name],
			[uiLabel('Processor cores'), () => navigator.hardwareConcurrency],
			[uiLabel('Memory'), () => extras().deviceMemory && `≈ ${extras().deviceMemory} GB`],
			[uiLabel('Model and version'), model],
			[uiLabel('Fingers on the screen at once'), () => navigator.maxTouchPoints],
			[uiLabel('Camera and microphone'), devices, false],
			[uiLabel('Battery'), battery, false]
		),
		group(
			uiLabel('Your browser'),
			uiLabel('Which one you use, and whether it’s up to date.'),
			[uiLabel('How it introduces itself'), () => navigator.userAgent],
			[uiLabel('System'), () => navigator.platform],
			[
				uiLabel('Asks websites not to track you'),
				() => (navigator.doNotTrack === '1' || extras().globalPrivacyControl ? yes : no),
				false
			]
		),
		group(
			uiLabel('Your languages and where you are'),
			uiLabel('Which country you’re probably in, and which languages you understand.'),
			// Chrome names fewer of them in an Incognito window.
			[uiLabel('Preferred languages'), () => navigator.languages.join(', '), false],
			[uiLabel('Time zone'), zone],
			[
				uiLabel('How you write numbers and dates'),
				() => `${(1_234_567.8).toLocaleString()} · ${new Date(2027, 11, 31).toLocaleDateString()}`
			],
			[uiLabel('Keyboard'), keyboard],
			[uiLabel('Voices for reading aloud'), voices, false]
		),
		group(
			uiLabel('Your settings'),
			uiLabel('Habits and needs. Large text or strong contrast can hint at poor eyesight.'),
			[uiLabel('Dark colours'), flag('(prefers-color-scheme: dark)'), false],
			[uiLabel('Less movement'), flag('(prefers-reduced-motion: reduce)')],
			[uiLabel('More contrast'), flag('(prefers-contrast: more)')],
			[
				uiLabel('Size of ordinary text'),
				() => `${parseFloat(getComputedStyle(document.documentElement).fontSize)} px`
			],
			[uiLabel('Size of the window'), () => `${innerWidth} × ${innerHeight}`, false],
			[uiLabel('Connection'), connection, false]
		),
		group(
			uiLabel('Your fonts'),
			uiLabel('Which system and which programs you have, such as Microsoft Office.'),
			[uiLabel('Found on this device'), fonts]
		),
		group(
			uiLabel('How your device draws and calculates'),
			uiLabel(
				'Tiny differences between chips, drivers and systems. Each makes a code that stays the same for months.'
			),
			[PICTURE, pictureCode],
			[
				uiLabel('Code of the graphics driver'),
				async () => {
					const limits = (await chip)?.limits;
					return limits && codeOf(limits);
				}
			],
			[uiLabel('Code of a sound'), soundCode]
		)
	];
}
/** One short code for everything that stays the same. */
export async function codeFor(groups: TraitGroup[]): Promise<string> {
	const steady = groups.flatMap(({ traits }) =>
		traits.filter((trait) => trait.isSteady).map((trait) => trait.value)
	);
	// Summer time changes what stands behind the time zone.
	const values = (await Promise.all(steady)).map((value) => value.replace(/ \(UTC.*\)$/, ''));
	return (await codeOf(JSON.stringify(values))).toUpperCase().replace(/(.{4})(?=.)/g, '$1 ');
}
