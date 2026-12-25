/** Harper, an English checker in WebAssembly. Load this only in a worker: setting it up and checking both block. */
import { createBinaryModuleFromUrl, Dialect, LocalLinter, SuggestionKind } from 'harper.js';
import { follow, swapped, unreadable, type Finding, type GrammarDialect } from './grammar';

const DIALECTS: Record<GrammarDialect, Dialect> = { us: Dialect.American, uk: Dialect.British, in: Dialect.Indian, au: Dialect.Australian, ca: Dialect.Canadian };
const FIXES: Record<SuggestionKind, Finding['fixes'][number]['type']> = { [SuggestionKind.Replace]: 'replace', [SuggestionKind.Remove]: 'remove', [SuggestionKind.InsertAfter]: 'after' };
/**
 * Stands in for each word the engine can't read. Left out, the words around it would look adjacent, and “is राम.”
 * would seem to have a space too many. This one is a noun it knows, and accepts after both “a” and “an”.
 */
const STAND_IN = 'SQL';

export interface GrammarEngine {
	check: (text: string, dialect: GrammarDialect) => Promise<Finding[]>;
}

export async function loadGrammar(wasmUrl: string, dialect: GrammarDialect): Promise<GrammarEngine> {
	const linter = new LocalLinter({ binary: createBinaryModuleFromUrl(wasmUrl, 'slim'), dialect: DIALECTS[dialect] });
	await linter.setup();
	return {
		async check(text, dialect) {
			await linter.setDialect(DIALECTS[dialect]);
			const words = unreadable(text);
			const lints = await linter.lint(swapped(text, words, STAND_IN), { language: 'plaintext' });
			const findings = lints.map((lint) => {
				const { start, end } = lint.span();
				const fixes = lint.suggestions().map((s) => ({ type: FIXES[s.kind()], text: s.get_replacement_text() }));
				const finding = { start, end, kind: lint.lint_kind(), message: lint.message(), fixes };
				lint.free();
				return finding;
			});
			// Put the words back one by one. Findings move along, and those about a stand-in go.
			return words.reduce((found, { start, end }) => follow(found, { start, end, before: STAND_IN }), findings);
		}
	};
}
