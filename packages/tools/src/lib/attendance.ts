/** Attendance against a target percentage, in whole classes (integer arithmetic, no rounding of the target). */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { basisPoints, whole } from './amounts';

export interface ClassCount {
	name: string;
	attended: string;
	held: string;
	/** Classes still to be held, if known. */
	left: string;
}

export const MAX_COURSES = 20;

export type Outlook =
	/** On or above the target: the next `miss` classes can be missed. */
	| { kind: 'spare'; miss: number; held: number }
	/** Below it: attend the next `attend` classes without a break. */
	| { kind: 'behind'; attend: number; held: number }
	/** Of a known number left, attend at least `attend`. */
	| { kind: 'plan'; attend: number; miss: number; left: number }
	/** Not reachable: attending everything gives `best`, rounded down to 0.01. Both are null for a 100% target already missed. */
	| { kind: 'out'; best: number | null; left: number | null }
	| { kind: 'none' };

export interface Standing {
	attended: number;
	held: number;
	/** Null before the first class. */
	percent: number | null;
	met: boolean;
	outlook: Outlook;
}

const FULL = 10000;
const share = (attended: number, held: number) => (held ? (100 * attended) / held : null);

/** `target` is in hundredths of a percent. */
export function standing(attended: number, held: number, left: number | null, target: number): Standing {
	const met = held > 0 && attended * FULL >= target * held;
	const base = { attended, held, percent: share(attended, held), met };
	if (left !== null) {
		const total = held + left;
		if (!total) return { ...base, outlook: { kind: 'none' } };
		const attend = Math.max(0, Math.ceil((target * total) / FULL) - attended);
		if (attend > left) return { ...base, outlook: { kind: 'out', best: Math.floor((FULL * (attended + left)) / total) / 100, left } };
		return { ...base, outlook: { kind: 'plan', attend, miss: left - attend, left } };
	}
	if (!held) return { ...base, outlook: { kind: 'none' } };
	if (met) {
		const miss = Math.floor((attended * FULL) / target) - held;
		return { ...base, outlook: { kind: 'spare', miss, held: held + miss } };
	}
	if (target === FULL) return { ...base, outlook: { kind: 'out', best: null, left: null } };
	const attend = Math.ceil((target * held - attended * FULL) / (FULL - target));
	return { ...base, outlook: { kind: 'behind', attend, held: held + attend } };
}

export interface AttendanceReport {
	/** In the same order as the entered rows; null for one that isn't filled in yet. */
	courses: (Standing | null)[];
	all: Standing;
	target: number;
}

export function attendanceReport(rows: ClassCount[], targetText: string): AttendanceReport {
	const target = basisPoints(targetText, uiLabel('Target attendance (%)'), 1, 100);
	let attended = 0;
	let held = 0;
	let left: number | null = 0;
	const courses = rows.map((row, i) => {
		if (!row.attended.trim() || !row.held.trim()) return null;
		const at = { subject: row.name.trim() || String(i + 1) };
		const total = whole(row.held, phrase('Classes held for subject {subject}', at), 0, 9999);
		const present = whole(row.attended, phrase('Classes attended for subject {subject}', at), 0, 9999);
		if (present > total)
			throw new ToolError(phrase('Subject {subject}: classes attended cannot be more than classes held.', at));
		const more = row.left.trim() ? whole(row.left, phrase('Classes left for subject {subject}', at), 0, 9999) : null;
		attended += present;
		held += total;
		// A combined plan needs every subject's remaining classes.
		left = left === null || more === null ? null : left + more;
		return standing(present, total, more, target);
	});
	if (!courses.some(Boolean)) throw new ToolError('Enter the classes attended and held for at least one subject.');
	return { courses, all: standing(attended, held, left, target), target };
}
