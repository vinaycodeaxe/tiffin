/** Tries to sign in, in any kind of log, and the stories in them. */

export interface Try {
	/** Milliseconds since 1970. */
	time: number;
	user: string;
	from: string;
	worked: boolean;
	/** How many this stands for. */
	times?: number;
}
export interface Guessed {
	user: string;
	from: string;
	failures: number;
	time: number;
}

/** Failures within a day that make a success worth a look: of the same account from the same address, or of one of both. */
const FEW = 5;
const MANY = 10;
const DAY = 86_400_000;
const local = (from: string) => !from || from === '::1' || from === '127.0.0.1';

/** Sign-ins that worked after many that didn't. `tries` are in order of time. */
export function guessed(tries: Iterable<Try>): Guessed[] {
	const found: Guessed[] = [];
	const failures = new Map<string, { time: number; times: number }[]>();
	/** Where each account signed in before. Somebody else's failures don't make that suspicious. */
	const usual = new Set<string>();
	for (const { user, from, time, worked, times = 1 } of tries) {
		const name = user.toLowerCase();
		const keys = [`both ${name} ${from}`, `user ${name}`, ...(local(from) ? [] : [`from ${from}`])];
		if (!worked) {
			for (const key of keys) {
				const list = failures.get(key);
				if (!list) failures.set(key, [{ time, times }]);
				else {
					const last = list.at(-1)!;
					// Thousands of tries an hour need one place, not thousands.
					if (time - last.time < 60_000) last.times += times;
					else list.push({ time, times });
				}
			}
			continue;
		}
		const [both = 0, same = 0, near = 0] = keys.map((key) => (failures.get(key) ?? []).reduce((sum, one) => (time - one.time <= DAY ? sum + one.times : sum), 0));
		const elsewhere = usual.has(keys[0]!) ? 0 : same;
		usual.add(keys[0]!);
		if (both < FEW && elsewhere < MANY && near < MANY) continue;
		found.push({ user, from, failures: Math.max(both, elsewhere, near), time });
		// The same story isn't told again with the next success.
		for (const key of keys) failures.delete(key);
	}
	return found;
}
