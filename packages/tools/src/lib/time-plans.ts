import { english, ToolError, uiLabel, type Translator } from '@tiffin/core';
import { durationMs } from './duration';
import { decimal, exact, fraction, rounded, scaled } from './rational';

export function pacePlan(distance: string, elapsed: string, interval: string) {
	const total = scaled(distance, 6, 'Distance');
	const step = scaled(interval, 6, uiLabel('Split distance'));
	const ms = BigInt(durationMs(elapsed, 'Elapsed time', 100000));
	if (total <= 0n || step <= 0n) throw new ToolError('Distance and split distance must be positive.');
	if (total > 500n * step) throw new ToolError('Use a longer split distance for at most 500 splits.');
	const unit = 1_000_000n;
	const pace = fraction(ms * unit, total);
	const distanceText = (n: bigint) => decimal(fraction(n, unit), 6);
	const rows = [];
	let previous = 0n;
	for (let start = 0n; start < total; start += step) {
		const end = start + step > total ? total : start + step;
		// Round cumulative marks, not each split independently: the parts always sum to the finish.
		const at = rounded({ n: ms * end, d: total });
		rows.push({ distance: distanceText(end - start), mark: distanceText(end), ms: Number(at - previous), at: Number(at) });
		previous = at;
	}
	return { paceMs: rounded(pace), seconds: exact(fraction(ms * unit, total * 1000n)), rows };
}

export type ClockMode = 'stopwatch' | 'countdown' | 'rounds';

export function clockPlan(mode: ClockMode, work: string, rest: string, rounds: string) {
	const focusMs = mode === 'stopwatch' ? 0 : durationMs(work, mode === 'rounds' ? uiLabel('Focus duration') : 'Countdown', 168);
	const restMs = mode === 'rounds' ? durationMs(rest, uiLabel('Rest duration'), 168) : 0;
	const count = mode === 'rounds' ? Number(scaled(rounds, 0, uiLabel('Rounds'))) : 1;
	if (count < 1 || count > 100) throw new ToolError('Use 1 to 100 rounds.');
	return { mode, focusMs, restMs, count };
}

/** Derive the current round directly, even if a delayed callback skipped several phases. */
export function clockReading(plan: ReturnType<typeof clockPlan>, elapsed: number, tr: Translator = english) {
	const { mode, focusMs, restMs, count } = plan;
	if (mode === 'stopwatch') return { label: 'Elapsed', ms: elapsed, done: false };
	const cycle = focusMs + restMs;
	if (elapsed >= cycle * count - restMs)
		return { label: mode === 'rounds' ? 'All rounds complete' : 'Time is up', ms: 0, done: true };
	if (mode === 'countdown') return { label: 'Remaining', ms: focusMs - elapsed, done: false };
	const position = elapsed % cycle;
	const rest = position >= focusMs;
	return {
		label: tr('{phase} · round {round} of {count}', {
			phase: rest ? tr('Rest time') : tr('Focus time'),
			round: Math.floor(elapsed / cycle) + 1,
			count
		}),
		ms: (rest ? cycle : focusMs) - position,
		done: false
	};
}
