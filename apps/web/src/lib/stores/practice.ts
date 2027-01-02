/**
 * How far somebody got in the practice lab. It stays in this tab, and on the device only for those who ask for it. The
 * Privacy center counts and erases it without the lab.
 */
export const practiceKey = 'tiffin:practice-lab';

export interface Practice {
	/** IDs of levels whose flag was found, and of those whose mistake was repaired, too. */
	found: string[];
	fixed: string[];
}

function read(storage: Storage): Practice | null {
	const saved: unknown = JSON.parse(storage.getItem(practiceKey) ?? 'null');
	if (!saved || typeof saved !== 'object') return null;
	const list = (value: unknown) =>
		Array.isArray(value)
			? value.filter((id): id is string => typeof id === 'string').slice(0, 50)
			: [];
	const { found, fixed } = saved as Record<string, unknown>;
	return { found: list(found), fixed: list(fixed) };
}

/** What's kept on the device, if somebody asked for that. */
export const keptPractice = (): Practice | null => read(localStorage);

/** Where this tab got to, or an earlier one. Storage can be switched off. */
export function readPractice(): Practice & { kept: boolean } {
	const at = (storage: () => Storage) => {
		try {
			return read(storage());
		} catch {
			return null;
		}
	};
	const kept = at(() => localStorage);
	const both = [kept, at(() => sessionStorage)].filter((saved) => saved !== null);
	const all = (part: 'found' | 'fixed') => [...new Set(both.flatMap((saved) => saved[part]))];
	return { found: all('found'), fixed: all('fixed'), kept: !!kept };
}

/** Returns whether it's kept as asked. */
export function savePractice(practice: Practice, keep: boolean): boolean {
	const text = JSON.stringify(practice);
	try {
		sessionStorage.setItem(practiceKey, text);
	} catch {
		/* Then it lasts as long as the page. */
	}
	try {
		if (keep) localStorage.setItem(practiceKey, text);
		else localStorage.removeItem(practiceKey);
		return true;
	} catch {
		return !keep;
	}
}

export function removePractice(): void {
	localStorage.removeItem(practiceKey);
	sessionStorage.removeItem(practiceKey);
}
