/** Files can claim any time, also ones that no calendar has. */

/** Nothing for a time that JavaScript can't show. */
export const isoTime = (ms: number): string => (Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : '');
/** Wrong clocks and damaged lines bring others, and one of those would make the rest of a timeline invisible. */
export const sane = (ms: number): boolean => ms > Date.UTC(1995, 0) && ms < Date.UTC(2100, 0);
