/** soffice.js without run-time code generation, with its thread pool exported. Throws if the glue isn't the version the patches expect. */
export function patchGlue(text: string): string;
/** The glue as an ES module whose default export runs it with a given Module object. */
export function esmGlue(safeText: string): string;
/** Licence and source notice shipped next to the glue. */
export function officeNotice(): string;
