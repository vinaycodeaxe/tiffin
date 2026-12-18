import { phrase, ToolError } from '@tiffin/core';
import { epochToNs, nsToEpoch } from './datetime';

const SECOND = 1_000_000_000n;
const unitNs = new Map([
	['d', 86400n * SECOND], ['h', 3600n * SECOND], ['min', 60n * SECOND], ['m', 60n * SECOND],
	['s', SECOND], ['ms', 1_000_000n], ['us', 1000n], ['ns', 1n]
]);

/** Unsigned elapsed time, not a date. Two fields mean minutes and seconds. */
export function durationNs(text: string, label = 'Duration'): bigint {
	if (text.length > 64) throw new ToolError(phrase('{label}: use at most 64 characters per duration.', { label: phrase(label) }));
	const s = text.trim();
	const clock = /^(\d{1,12}):(?:([0-5]\d):)?([0-5]\d(?:\.\d{1,9})?)$/.exec(s);
	if (clock) {
		const minutes = clock[2] ? BigInt(clock[1]!) * 60n + BigInt(clock[2]) : BigInt(clock[1]!);
		return minutes * 60n * SECOND + epochToNs(clock[3]!, 's')!;
	}
	const match = /^(\d{0,12})(?:\.(\d{1,9}))?\s*([a-z]+)$/.exec(s);
	const unit = match && unitNs.get(match[3]!);
	if (!match || (!match[1] && !match[2]) || !unit)
		throw new ToolError(
			phrase(
				'{label}: use H:MM:SS, M:SS or a value like 1.5h or 100ms. Use 00–59 after a colon and up to 9 fractional digits.',
				{ label: phrase(label) }
			)
		);
	const part = match[2] ?? '';
	const numerator = BigInt(`${match[1]}${part}`) * unit;
	const divisor = 10n ** BigInt(part.length);
	if (numerator % divisor) throw new ToolError(
		phrase('{label}: the smallest supported unit is one nanosecond.', { label: phrase(label) })
	);
	return numerator / divisor;
}

export function durationTotal(input: string) {
	if (input.length > 8192) throw new ToolError('Limit the durations to 8192 characters.');
	let total = 0n;
	let count = 0;
	for (const line of input.replaceAll('−', '-').split(/[\r\n]/)) {
		if (!line.trim()) continue;
		for (const term of line.trim().split(/(?=[+-])/)) {
			if (++count > 100) throw new ToolError('Use no more than 100 durations.');
			const ns = durationNs(term.replace(/^[+-]/, ''), `Duration ${count}`);
			total += term.startsWith('-') ? -ns : ns;
		}
	}
	if (!count) throw new ToolError('Enter at least one duration.');
	const abs = total < 0n ? -total : total;
	const hours = abs / SECOND / 3600n;
	const minutes = abs / SECOND / 60n % 60n;
	const seconds = abs % (60n * SECOND);
	const iso = `${total < 0n ? '-' : ''}PT${hours ? hours + 'H' : ''}${minutes ? minutes + 'M' : ''}${seconds || !abs ? nsToEpoch(seconds, 's') + 'S' : ''}`;
	return { total, count, iso, seconds: nsToEpoch(total, 's') };
}

export function elapsedText(ns: bigint) {
	const abs = ns < 0n ? -ns : ns;
	const pad = (n: bigint) => String(n).padStart(2, '0');
	const seconds = abs / SECOND;
	const tail = String(abs % SECOND).padStart(9, '0').replace(/0+$/, '').padEnd(3, '0');
	return `${ns < 0n ? '-' : ''}${pad(seconds / 3600n)}:${pad(seconds / 60n % 60n)}:${pad(seconds % 60n)}.${tail}`;
}

export const clockText = (ms: number | bigint) => elapsedText(BigInt(ms) * 1_000_000n);

export function durationMs(text: string, label: string, limitHours: number) {
	const ns = durationNs(text, label);
	if (!ns || ns % 1_000_000n || ns > BigInt(limitHours) * 3600n * SECOND)
		throw new ToolError(
			phrase('{label}: use 1 millisecond to {limitHours} hours, in whole milliseconds.', { label: phrase(label), limitHours })
		);
	return Number(ns / 1_000_000n);
}
