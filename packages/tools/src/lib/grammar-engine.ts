/** Harper, an English checker in WebAssembly. Load this only in a worker: setting it up and checking both block. */
import { createBinaryModuleFromUrl, Dialect, LocalLinter, SuggestionKind } from 'harper.js';
import type { Finding, GrammarDialect } from './grammar';

const DIALECTS: Record<GrammarDialect, Dialect> = { us: Dialect.American, uk: Dialect.British, in: Dialect.Indian, au: Dialect.Australian, ca: Dialect.Canadian };
const FIXES: Record<SuggestionKind, Finding['fixes'][number]['type']> = { [SuggestionKind.Replace]: 'replace', [SuggestionKind.Remove]: 'remove', [SuggestionKind.InsertAfter]: 'after' };
/**
 * Hidden from the engine, as a Rust regular expression: runs longer than any English word, such as pasted Base64,
 * which can use up all its memory; and words in other scripts or with separate accent marks, which it splits up
 * and calls misspelled.
 */
const HIDDEN = String.raw`\S*[\p{L}\p{N}_'’]{46,}\S*|[\p{L}\p{M}]*[\p{M}[\p{L}&&[^\p{Latin}]]][\p{L}\p{M}]*`;

export interface GrammarEngine {
	check: (text: string, dialect: GrammarDialect) => Promise<Finding[]>;
	isEnglish: (text: string) => Promise<boolean>;
}

export async function loadGrammar(wasmUrl: string, dialect: GrammarDialect): Promise<GrammarEngine> {
	const linter = new LocalLinter({ binary: createBinaryModuleFromUrl(wasmUrl, 'slim'), dialect: DIALECTS[dialect] });
	await linter.setup();
	return {
		isEnglish: (text) => linter.isLikelyEnglish(text),
		async check(text, dialect) {
			await linter.setDialect(DIALECTS[dialect]);
			const lints = await linter.lint(text, { language: 'plaintext', regex_mask: HIDDEN });
			return lints.map((lint) => {
				const { start, end } = lint.span();
				const fixes = lint.suggestions().map((s) => ({ type: FIXES[s.kind()], text: s.get_replacement_text() }));
				const finding = { start, end, kind: lint.lint_kind(), message: lint.message(), fixes };
				lint.free();
				return finding;
			});
		}
	};
}
