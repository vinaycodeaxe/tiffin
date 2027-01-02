/** What a list asks for: what's searched for, and in which order. */
export interface Query {
	search: string;
	sort: string;
	down: boolean;
}
/** A page of a list, and how many rows there are in all. */
export interface Found<T> {
	rows: T[];
	total: number;
}
/** Where a list gets its rows, and how they're saved as a table. */
export interface Listing<T> {
	load: (query: Query & { from: number; count: number }) => Promise<Found<T>>;
	save: (query: Query) => unknown;
}
