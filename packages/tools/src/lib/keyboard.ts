/** Physical keyboard layouts and what a test has seen of them. Keys are named by position (KeyboardEvent.code). */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';

export type KeyboardSize = 'full' | 'compact' | 'laptop';
export type KeyboardShape = 'ansi' | 'iso';
export type KeyboardLabels = 'pc' | 'mac';

export interface KeyCap {
	code: string;
	label: string;
	/** Width in key units. */
	width: number;
	/** Empty units before the key. */
	gap: number;
}

export interface KeyboardBlock {
	id: 'main' | 'navigation' | 'numbers';
	label: string;
	rows: KeyCap[][];
}

type Spec = string | [code: string, width?: number, gap?: number];

const FACE: Record<string, string> = {
	Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
	Comma: ',', Period: '.', Slash: '/', IntlBackslash: '\\', Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps',
	Enter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', MetaLeft: 'Win', MetaRight: 'Win',
	AltLeft: 'Alt', AltRight: 'Alt', ContextMenu: 'Menu', Space: 'Space', PrintScreen: 'PrtSc', ScrollLock: 'ScrLk', Pause: 'Pause',
	Insert: 'Ins', Home: 'Home', PageUp: 'PgUp', Delete: 'Del', End: 'End', PageDown: 'PgDn',
	ArrowUp: '↑', ArrowLeft: '←', ArrowDown: '↓', ArrowRight: '→',
	NumLock: 'Num', NumpadDivide: '/', NumpadMultiply: '*', NumpadSubtract: '-', NumpadAdd: '+', NumpadEnter: 'Enter', NumpadDecimal: '.', NumpadEqual: '='
};
const MAC_FACE: Record<string, string> = {
	Backspace: 'delete', Enter: 'return', CapsLock: 'caps', ShiftLeft: 'shift', ShiftRight: 'shift', ControlLeft: 'control', ControlRight: 'control',
	AltLeft: 'option', AltRight: 'option', MetaLeft: 'command', MetaRight: 'command', Escape: 'esc', Tab: 'tab', Insert: 'help', NumLock: 'clear',
	Delete: 'del', NumpadEnter: 'enter'
};

/** Short enough for the narrow keys beside the space bar. */
const MAC_CAP: Record<string, string> = { ControlLeft: 'ctrl', ControlRight: 'ctrl', AltLeft: 'opt', AltRight: 'opt', MetaLeft: 'cmd', MetaRight: 'cmd' };

export function keyFace(code: string, labels: KeyboardLabels): string {
	const mac = labels === 'mac' ? MAC_FACE[code] : undefined;
	return mac ?? FACE[code] ?? code.replace(/^(?:Key|Digit|Numpad)(?=.$)/, '');
}

const ARROWS: Record<string, string> = { ArrowUp: uiLabel('Up arrow'), ArrowDown: uiLabel('Down arrow'), ArrowLeft: uiLabel('Left arrow'), ArrowRight: uiLabel('Right arrow') };

/** A name for lists and screen readers, which need left, right and the number pad told apart. */
export function keyName(code: string, labels: KeyboardLabels): UiMessage {
	const key = keyFace(code, labels);
	if (ARROWS[code]) return ARROWS[code];
	if (code === 'IntlBackslash') return uiLabel('Extra key by left Shift');
	if (code.startsWith('Numpad') || code === 'NumLock') return phrase('Number pad {key}', { key });
	if (/^(?:Shift|Control|Alt|Meta)Left$/.test(code)) return phrase('Left {key}', { key });
	if (/^(?:Shift|Control|Alt|Meta)Right$/.test(code)) return phrase('Right {key}', { key });
	// A lone comma or quote is easy to miss and often isn't read aloud, so add the browser's name for the key.
	return /^[^\w\s]$/.test(key) ? `${key} (${code})` : key;
}

const letters = (keys: string): Spec[] => [...keys].map((c) => `Key${c}`);

function mainRows(shape: KeyboardShape, labels: KeyboardLabels): Spec[][] {
	const f = Array.from({ length: 12 }, (_, i): Spec => [`F${i + 1}`, 1, i === 0 ? 1 : i % 4 === 0 ? 0.5 : 0]);
	const iso = shape === 'iso';
	return [
		['Escape', ...f],
		['Backquote', ...[...'1234567890'].map((d) => `Digit${d}`), 'Minus', 'Equal', ['Backspace', 2]],
		[['Tab', 1.5], ...letters('QWERTYUIOP'), 'BracketLeft', 'BracketRight', iso ? ['Enter', 1.5] : ['Backslash', 1.5]],
		[['CapsLock', 1.75], ...letters('ASDFGHJKL'), 'Semicolon', 'Quote', ...(iso ? (['Backslash'] as Spec[]) : ([['Enter', 2.25]] as Spec[]))],
		[...(iso ? ([['ShiftLeft', 1.25], 'IntlBackslash'] as Spec[]) : ([['ShiftLeft', 2.25]] as Spec[])), ...letters('ZXCVBNM'), 'Comma', 'Period', 'Slash', ['ShiftRight', 2.75]],
		labels === 'mac'
			? [['ControlLeft', 1.5], ['AltLeft', 1.25], ['MetaLeft', 1.5], ['Space', 6.5], ['MetaRight', 1.5], ['AltRight', 1.25], ['ControlRight', 1.5]]
			: [['ControlLeft', 1.25], ['MetaLeft', 1.25], ['AltLeft', 1.25], ['Space', 6.25], ['AltRight', 1.25], ['MetaRight', 1.25], ['ContextMenu', 1.25], ['ControlRight', 1.25]]
	];
}

const arrows: Spec[][] = [[['ArrowUp', 1, 1]], ['ArrowLeft', 'ArrowDown', 'ArrowRight']];

export function keyboardLayout(size: KeyboardSize, shape: KeyboardShape, labels: KeyboardLabels): KeyboardBlock[] {
	const caps = (rows: Spec[][]) =>
		rows.map((row) => row.map((spec): KeyCap => {
			const [code, width = 1, gap = 0] = typeof spec === 'string' ? [spec] : spec;
			return { code, label: (labels === 'mac' && MAC_CAP[code]) || keyFace(code, labels), width, gap };
		}));
	const navigation: Spec[][] = [
		labels === 'mac' ? ['F13', 'F14', 'F15'] : ['PrintScreen', 'ScrollLock', 'Pause'],
		['Insert', 'Home', 'PageUp'],
		['Delete', 'End', 'PageDown'],
		[],
		...arrows
	];
	const numbers: Spec[][] = labels === 'mac'
		? [[], ['NumLock', 'NumpadEqual', 'NumpadDivide', 'NumpadMultiply'], ['Numpad7', 'Numpad8', 'Numpad9', 'NumpadSubtract'], ['Numpad4', 'Numpad5', 'Numpad6', 'NumpadAdd'], ['Numpad1', 'Numpad2', 'Numpad3', 'NumpadEnter'], [['Numpad0', 2], 'NumpadDecimal']]
		: [[], ['NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract'], ['Numpad7', 'Numpad8', 'Numpad9', 'NumpadAdd'], ['Numpad4', 'Numpad5', 'Numpad6'], ['Numpad1', 'Numpad2', 'Numpad3', 'NumpadEnter'], [['Numpad0', 2], 'NumpadDecimal']];
	const blocks: KeyboardBlock[] = [{ id: 'main', label: uiLabel('Main keys'), rows: caps(mainRows(shape, labels)) }];
	blocks.push({ id: 'navigation', label: uiLabel('Navigation keys'), rows: caps(size === 'laptop' ? [[], [], [], [], ...arrows] : navigation) });
	if (size === 'full') blocks.push({ id: 'numbers', label: uiLabel('Number pad'), rows: caps(numbers) });
	return blocks;
}

export const layoutCodes = (blocks: KeyboardBlock[]) => blocks.flatMap((b) => b.rows.flatMap((row) => row.map((key) => key.code)));

export interface KeySeen {
	/** Keys down now, with the time each went down. */
	held: ReadonlyMap<string, number>;
	tested: ReadonlySet<string>;
	/** The most keys held together so far. */
	most: number;
}

export const nothingSeen: KeySeen = { held: new Map(), tested: new Set(), most: 0 };
const MODIFIER = /^(?:Shift|Control|Alt|Meta)(?:Left|Right)$/;

export function keyDown(seen: KeySeen, code: string, now: number): KeySeen {
	const tested = new Set(seen.tested).add(code);
	// Macs report Caps Lock going on as a press and going off as a release, so it is never "held".
	if (code === 'CapsLock' || seen.held.has(code)) return { ...seen, tested };
	const held = new Map(seen.held).set(code, now);
	return { held, tested, most: Math.max(seen.most, held.size) };
}

export function keyUp(seen: KeySeen, code: string): KeySeen {
	const held = new Map(seen.held);
	held.delete(code);
	// macOS sends no release for keys let go while Command is down. They would look stuck forever.
	if (code.startsWith('Meta')) for (const other of held.keys()) if (!MODIFIER.test(other)) held.delete(other);
	// Windows reports Print Screen only as a release.
	return { ...seen, held, tested: new Set(seen.tested).add(code) };
}

export const allUp = (seen: KeySeen): KeySeen => ({ ...seen, held: new Map() });

/** Long enough that a normal press never counts. */
export const STUCK_MS = 5000;
export const stuckKeys = (seen: KeySeen, now: number) => [...seen.held].filter(([, since]) => now - since >= STUCK_MS).map(([code]) => code);
