/** Errors browsers, and code compiled to WebAssembly, report when a part of a tool can't be fetched (offline, or gone after an update). */
const LOAD_FAILURE =
	/dynamically imported module|Importing a module script failed|Failed to fetch|Load failed|NetworkError|fetching of the wasm failed/i;

export const isLoadFailure = (message: string | undefined): boolean => LOAD_FAILURE.test(message ?? '');
