import { CODE_CACHE } from '#lib/cache-names.js';
import { phrase, renderMessage, type MessageValues, type UiMessage } from '@tiffin/core';
import { direction, type Locale } from './languages';

type Dictionary = Record<string, string>;

// Only the content-addressed, base-aware URLs are bundled. English lives at each call site.
const urls = import.meta.glob<string>('./locales/*.json', {
	query: '?url&no-inline',
	import: 'default',
	eager: true
});

async function load(locale: Locale, signal: AbortSignal): Promise<Dictionary> {
	const url = urls[`./locales/${locale}.json`];
	if (!url) throw new Error(`Missing language pack: ${locale}`);
	let cache: Cache | undefined;
	let saved: Response | undefined;
	if ('caches' in globalThis && !import.meta.env.DEV) {
		try {
			cache = await caches.open(CODE_CACHE);
			saved = await cache.match(url);
		} catch (error) {
			console.warn('Could not read saved languages:', error);
		}
	}
	signal.throwIfAborted();
	const response = saved ?? (await fetch(url, { mode: 'same-origin', redirect: 'error', signal }));
	if (!response.ok) throw new Error(`${locale}: HTTP ${response.status}`);
	const text = await response.text();
	const data: unknown = JSON.parse(text);
	if (
		!data ||
		typeof data !== 'object' ||
		!Object.hasOwn(data, 'Settings') ||
		!Object.hasOwn(data, 'Interface language') ||
		!Object.hasOwn(data, 'How to use {title}') ||
		!Object.values(data).every((s) => typeof s === 'string' && s.trim())
	)
		throw new Error(`Invalid language pack: ${locale}`);
	// Don't cache an error page or an incomplete download. Wait for storage before reporting success.
	if (cache && !saved && !signal.aborted) {
		try {
			await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } }));
		} catch (error) {
			console.warn('Language available in this tab only:', error);
		}
	}
	return data as Dictionary;
}

export async function clearLanguages(): Promise<void> {
	if (!('caches' in globalThis) || import.meta.env.DEV) return;
	const cache = await caches.open(CODE_CACHE);
	await Promise.all(Object.values(urls).map((url) => cache.delete(url)));
}

class Language {
	current = $state<Locale>('en');
	pending = $state<Locale>();
	messages = $state.raw<Dictionary>({});
	private controller?: AbortController;

	async select(locale: Locale, onSelected?: () => void): Promise<void> {
		this.controller?.abort();
		this.pending = undefined;
		// Explicitly choosing English while a saved pack is unavailable is still a choice.
		if (locale === this.current) {
			onSelected?.();
			return;
		}
		const { signal } = (this.controller = new AbortController());
		this.pending = locale;
		try {
			const next = locale === 'en' ? {} : await load(locale, signal);
			if (signal.aborted) return;
			this.messages = next;
			this.current = locale;
			document.documentElement.lang = locale;
			document.documentElement.dir = direction(locale);
			onSelected?.();
		} catch (error) {
			if (signal.aborted) return;
			throw error;
		} finally {
			if (!signal.aborted) this.pending = undefined;
		}
	}
}

export const language = new Language();

/** Translate app copy only. Values are inserted once, as plain text, never as lookup keys or HTML. */
export function tr(source: UiMessage | undefined | null, values?: MessageValues): string {
	if (!source) return '';
	const dict = language.messages;
	return renderMessage(values ? phrase(source, values) : source, (key) => {
		const trimmed = key.trim();
		if (!Object.hasOwn(dict, trimmed)) return key;
		const translation = dict[trimmed]!;
		return key === trimmed ? translation : key.replace(trimmed, () => translation);
	});
}
