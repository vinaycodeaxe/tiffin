import { phrase, type UiMessage } from '@tiffin/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { paced } from './pace';

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => void vi.useRealTimers());

test('ticks are thinned out, but not the first, the last or one that says something new', () => {
	const told: number[] = [];
	const tell = paced((fraction) => told.push(fraction));
	const at = (what: string, where: string): UiMessage =>
		phrase('{what} · {where}', { what: phrase(what), where });
	tell(0.1, at('Reading', '1:00'));
	tell(0.11, at('Reading', '1:01'));
	tell(0.12, at('Listening', '0:01'));
	tell(0.13, at('Listening', '0:02'));
	tell(0.14, at('Listening', '0:03'), 'prepare');
	tell(0.15, at('Listening', '0:04'));
	vi.advanceTimersByTime(100);
	tell(0.16, at('Listening', '0:05'));
	tell(1, at('Listening', '0:06'));
	expect(told).toEqual([0.1, 0.12, 0.14, 0.15, 0.16, 1]);
});
