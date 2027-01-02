const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** 1536 → "1.5 KB" (base 1024, like Finder/Explorer show for files). */
export function formatBytes(bytes: number, digits = 1): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '—';
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	let v = bytes;
	let i = 0;
	while (v >= 1024 && i < UNITS.length - 1) {
		v /= 1024;
		i++;
	}
	const d = v >= 100 ? 0 : digits;
	return `${v.toFixed(d).replace(/\.0+$/, '')} ${UNITS[i]}`;
}

/** 1234567 → "1,234,567", or as the browser's language groups it. Always with the digits 0 to 9: some languages have their own. */
export function formatCount(count: number): string {
	return count.toLocaleString(undefined, { numberingSystem: 'latn' });
}

/** Signed percentage change: (before 100, after 40) → "-60%". Never "-100%" while something is left. */
export function formatDelta(before: number, after: number): string {
	if (before <= 0) return '';
	const pct = Math.max(after > 0 ? -99 : -100, Math.round(((after - before) / before) * 100));
	return `${pct > 0 ? '+' : ''}${pct}%`;
}

export function formatDuration(ms: number): string {
	// Rounded first, and then divided: otherwise there can be 60 seconds left over.
	if (Math.round(ms) < 1000) return `${Math.max(0, Math.round(ms))} ms`;
	if (Math.round(ms / 100) < 100) return `${(ms / 1000).toFixed(1)} s`;
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	const rem = s % 60;
	if (m < 60) return `${m} min${rem ? ` ${rem} s` : ''}`;
	const h = Math.floor(m / 60);
	return `${h} h ${m % 60} min`;
}
