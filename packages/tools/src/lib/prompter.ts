/** A teleprompter's pace and controls. */
import { wordList } from './text';

/** Words per minute. Most presenters are comfortable around 130. */
export const PROMPTER_SPEED = { min: 40, max: 300, step: 10, start: 130 };
/** Text height in pixels. */
export const PROMPTER_SIZE = { min: 24, max: 140, step: 4, start: 56 };
export const MAX_SCRIPT = 100_000;

export function scriptTime(text: string, wpm: number): { words: number; seconds: number } {
	const words = wordList(text).length;
	return { words, seconds: wpm > 0 ? (words / wpm) * 60 : 0 };
}

/** Pixels a second for a script `height` pixels tall to pass by in the time it takes to say. */
export const scrollRate = (height: number, seconds: number) => (seconds > 0 ? height / seconds : 0);

export function stepped(value: number, by: number, range: { min: number; max: number; step: number }): number {
	return Math.min(range.max, Math.max(range.min, value + by * range.step));
}

export type PrompterAction = 'toggle' | 'back' | 'faster' | 'slower' | 'restart' | 'larger' | 'smaller' | 'mirror' | 'exit';

/** Presentation remotes act as keyboards: next and previous send Page Down and Page Up, start F5, blank a full stop. */
const KEYS = new Map<string, PrompterAction>([
	...[' ', 'Enter', 'PageDown', 'ArrowRight', 'F5', '.', 'b'].map((key) => [key, 'toggle'] as const),
	...['PageUp', 'ArrowLeft'].map((key) => [key, 'back'] as const),
	['ArrowUp', 'faster'],
	['ArrowDown', 'slower'],
	['Home', 'restart'],
	['+', 'larger'],
	['=', 'larger'],
	['-', 'smaller'],
	['m', 'mirror'],
	['Escape', 'exit']
]);

export function prompterAction(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): PrompterAction | null {
	if (event.ctrlKey || event.metaKey || event.altKey) return null;
	return KEYS.get(event.key.length === 1 ? event.key.toLowerCase() : event.key) ?? null;
}

/** Where to go back to: the start of this paragraph, or of the one before when this one has only just begun. */
export function previousParagraph(starts: number[], position: number, slack: number): number {
	return starts.filter((start) => start < position - slack).at(-1) ?? 0;
}
