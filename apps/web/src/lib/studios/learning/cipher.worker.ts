/// <reference lib="webworker" />
// Searches for the cipher and its key away from the page, and tells it the best readings again and again.
import { find, type Progress } from '@tiffin/tools/security/cipher/find';
import { letterShares } from '@tiffin/tools/security/cipher/solve';
import { LANGUAGES, loadModels, type Language } from '@tiffin/tools/security/cipher/language';

export interface Search {
	/** 0 stops what's going on. */
	id: number;
	text: string;
	/** The page's language. The search for a key tries it, too, if it knows it. */
	spoken?: string;
	/** Only gets the languages, so that they're there when somebody needs them. */
	load?: boolean;
}
export type Answer = { id: number } & (
	{ progress: Progress; usual: Record<Language, number[]> } | { failed: string }
);

let current = 0;
/** Lets a newer request in between two ciphers. */
const pause = () => new Promise((next) => setTimeout(next));

self.onmessage = async ({ data: { id, text, spoken, load } }: MessageEvent<Search>) => {
	if (load) return void loadModels().catch(() => {});
	current = id;
	if (!id) return;
	const answer = (message: Answer) => postMessage(message);
	try {
		const models = await loadModels();
		const usual = letterShares(models);
		const own = LANGUAGES.find((language) => spoken?.startsWith(language));
		for (const progress of find(text, models, own)) {
			if (id !== current) return;
			answer({ id, progress, usual });
			await pause();
		}
	} catch (error) {
		if (id === current) answer({ id, failed: String(error) });
	}
};
