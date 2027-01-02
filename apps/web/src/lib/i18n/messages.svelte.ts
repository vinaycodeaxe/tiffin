import { CODE_CACHE } from '#lib/cache-names.js';
import { page } from '$app/state';
import { phrase, renderMessage, type MessageValues, type UiMessage } from '@tiffin/core';
import { direction, intlLocale, shield, type Locale } from './languages';

interface Index {
	schema: string;
	count: number;
	names: string[];
	guideSlots: Record<string, number[]>;
	hashes: Record<string, string>;
}

// Only URLs and the digest of the shared, optional index are in the default bundle.
const urls = import.meta.glob<string>('../../../.svelte-kit/tiffin/languages/*.json', {
	query: '?url&no-inline',
	import: 'default',
	eager: true
});

async function asset(name: string, signal: AbortSignal) {
	const url = urls[`../../../.svelte-kit/tiffin/languages/${name}.json`];
	if (!url) throw new Error(`Missing language asset: ${name}`);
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
	if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
	const bytes = await response.arrayBuffer();
	signal.throwIfAborted();
	const digest = crypto.subtle
		? btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))))
		: undefined;
	return {
		async read(expected: string | undefined): Promise<unknown> {
			if (!expected || (digest && digest !== expected)) {
				if (saved) await cache?.delete(url);
				throw new Error(`Mismatched language asset: ${name}`);
			}
			return JSON.parse(new TextDecoder().decode(bytes));
		},
		async save() {
			if (!cache || saved || signal.aborted) return;
			try {
				await cache.put(
					url,
					new Response(bytes, { headers: { 'Content-Type': 'application/json' } })
				);
			} catch (error) {
				console.warn('Language available in this tab only:', error);
			}
		}
	};
}

async function loadIndex(signal: AbortSignal) {
	const file = await asset('keys', signal);
	const data = (await file.read(__LANGUAGE_INDEX_HASH__)) as Index;
	if (
		!data ||
		!data.schema ||
		!Array.isArray(data.names) ||
		!data.guideSlots ||
		!data.hashes ||
		!Number.isSafeInteger(data.count) ||
		data.names.length > data.count
	)
		throw new Error(`Invalid language index: ${__LANGUAGE_INDEX_HASH__}`);
	const { names, ...index } = data;
	const slots = new Map(names.map((name, i) => [name, i]));
	if (slots.size !== names.length) throw new Error(`Duplicate language key in ${data.schema}`);
	await file.save();
	return { ...index, slots };
}

async function load(
	locale: Locale,
	signal: AbortSignal,
	known?: Awaited<ReturnType<typeof loadIndex>>
) {
	const [index, file] = await Promise.all([known ?? loadIndex(signal), asset(locale, signal)]);
	const data = (await file.read(index.hashes[locale])) as {
		schema: string;
		locale: string;
		values: string[];
	};
	if (
		!data ||
		data.locale !== locale ||
		data.schema !== index.schema ||
		!Array.isArray(data.values) ||
		data.values.length !== index.count ||
		!data.values.every((s) => typeof s === 'string' && s.trim())
	)
		throw new Error(`Invalid language pack: ${locale}`);
	await file.save();
	const { values } = data;
	function lookup(key: string): string {
		const trimmed = key.trim();
		const slot = index.slots.get(trimmed);
		if (slot === undefined) return key;
		const text = values[slot]!;
		return trimmed === key ? text : key.replace(trimmed, () => text);
	}
	return { locale, index, values, lookup };
}

export async function clearLanguages(): Promise<void> {
	language.forget();
	if (!('caches' in globalThis) || import.meta.env.DEV) return;
	const cache = await caches.open(CODE_CACHE);
	await Promise.all(Object.values(urls).map((url) => cache.delete(url)));
}

class Language {
	get current(): Locale {
		if (import.meta.env.SSR) return page.data.prerendered?.locale ?? 'en';
		return this.messages?.locale ?? 'en';
	}
	/** For numbers and dates, in Intl and toLocaleString(). */
	get intl(): string {
		return intlLocale(this.current, import.meta.env.SSR ? [] : navigator.languages);
	}
	pending = $state<Locale>();
	messages = $state.raw<Awaited<ReturnType<typeof load>>>();
	// Keep at most one decoded pack, even when toggling between English and a translation.
	private last?: Awaited<ReturnType<typeof load>>;
	private controller?: AbortController;

	/** The latest selection: over once that language is here, or couldn't load. */
	selection: Promise<void> = Promise.resolve();

	forget() {
		this.last = undefined;
	}

	select(locale: Locale, onSelected?: () => void): Promise<void> {
		return (this.selection = this.change(locale, onSelected));
	}

	private async change(locale: Locale, onSelected?: () => void): Promise<void> {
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
			const next =
				locale === 'en'
					? undefined
					: this.last?.locale === locale
						? this.last
						: await load(locale, signal, this.last?.index);
			if (signal.aborted) return;
			if (next) this.last = next;
			this.messages = next;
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

const fromRight = () => direction(language.current) === 'rtl';

/** For what code puts together and reads from left to right in every language, such as a position. In tr(), values do. */
export const ltr = (text: string) => (fromRight() ? `\u2066${text}\u2069` : text);

/** Only the build and the matching tool guide supply slots. Dynamic keys always require exact text. */
export function tr(
	source: UiMessage | undefined | null,
	values?: MessageValues,
	slot?: number
): string {
	if (!source) return '';
	const message = values ? phrase(source, values) : source;
	const fill = fromRight() ? shield : undefined;
	if (import.meta.env.SSR) {
		const copy = page.data.prerendered?.copy;
		const lookup = (key: string) => {
			const trimmed = key.trim();
			return copy && Object.hasOwn(copy, trimmed)
				? key.replace(trimmed, () => copy[trimmed]!)
				: key;
		};
		return renderMessage(message, lookup, fill);
	}
	const dict = language.messages;
	if (!dict || slot === undefined) return renderMessage(message, dict?.lookup, fill);
	const lookup = (key: string) => (key === source ? (dict.values[slot] ?? key) : dict.lookup(key));
	return renderMessage(message, lookup, fill);
}
