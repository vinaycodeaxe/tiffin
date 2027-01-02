import { accepts, overlaps, type ToolMeta, type ToolRegistry } from '@tiffin/core';
import { popularTools } from './categories';
import {
	formatType,
	normalized,
	taskQuery,
	vague,
	words,
	type Lookup,
	type TaskQuery
} from './search';

/** Home's popular tools, in order; also the first results and file suggestions. Add a tool by its ID. */
export const FEATURED = [
	'image.compress',
	'pdf.merge',
	'pdf.compress',
	'pdf.to-word',
	'image.convert',
	'pdf.from-images',
	'pdf.edit-sign',
	'media.compress',
	'image.remove-bg',
	'image.passport',
	'media.transcribe',
	'utility.qr'
];

// Use the same task labels for public links and search, including after a language change.
export const tasks = [
	{ id: 'brand-kit', icon: 'palette' },
	{ id: 'utility.application', icon: 'badge-check', title: 'Check application files' },
	{ id: 'scan-to-searchable-pdf', icon: 'book-open', title: 'Searchable study notes' },
	{ id: 'product-photo-pack', icon: 'images' },
	{ id: 'csv-to-api-json', icon: 'braces' },
	{ id: 'media.redact', icon: 'eye-off', title: 'Redact a recording' }
];

interface Matches {
	hits: ToolMeta[];
	strength: 'exact' | 'match' | 'partial';
}

/** What finds tools by what people type, among all tools or only some. */
export function toolSearch(
	registry: ToolRegistry,
	categories: { id: ToolMeta['category']; title: string }[]
) {
	const tools = registry.all();

	/** Everything in a category: what most people come for, then the rest from A to Z. */
	function categoryTools(id: ToolMeta['category']): ToolMeta[] {
		const popular = popularTools[id].flatMap((tool) => registry.get(tool) ?? []);
		const rest = registry.byCategory(id).filter((t) => !popular.includes(t));
		return [...popular, ...rest.sort((a, b) => a.title.localeCompare(b.title, 'en'))];
	}

	/** `loose`: when nothing fits every word, look again without some of them. */
	function toolMatches(q: TaskQuery, limit: number, translate?: Lookup, loose = true): Matches {
		const search = (s: string) => registry.search(s, tools.length, translate);
		const result = (hits: ToolMeta[], strength: Matches['strength'] = 'match', count = limit) => ({
			hits: [...new Set(hits)].slice(0, count),
			strength
		});
		if (!q.text) return result([...FEATURED.flatMap((id) => registry.get(id) ?? []), ...tools]);
		// A category query gets the whole category, popular tools first.
		const category = categories.find(
			(c) =>
				c.id === q.text ||
				normalized(c.title) === q.text ||
				(translate && normalized(translate(c.title)) === q.text)
		);
		const direct = search(q.term);
		if (category) {
			const group = categoryTools(category.id);
			const featured = FEATURED.map((id) => registry.get(id)).filter(
				(t): t is ToolMeta => t?.category === category.id
			);
			return result([...featured, ...group, ...direct], 'exact', Math.max(limit, group.length));
		}
		const named = (tool: ToolMeta, term: string) =>
			normalized(tool.title) === term ||
			(translate && normalized(translate(tool.title)) === term) ||
			tool.keywords.some((k) => normalized(k) === term);
		const exact = direct.filter((t) => named(t, q.term));
		// Said with a few words more, such as “free”, it's still the same task. A workflow isn't.
		// A single word that's left is too little to go by: “word file” isn't about counting words.
		const phrase = q.pair || q.workflow ? '' : q.terms.join(' ');
		if (!exact.length && q.terms.length > 1 && phrase !== q.term)
			exact.push(...search(phrase).filter((t) => named(t, phrase)));
		// Of several tools that say they do a task, the ones most people use come first.
		if (q.terms.length > 1)
			exact.sort((a, b) => Number(FEATURED.includes(b.id)) - Number(FEATURED.includes(a.id)));
		const shortcut = tasks.find(
			({ title }) =>
				title &&
				(normalized(title) === q.text || (translate && normalized(translate(title)) === q.text))
		);
		const destination = shortcut && registry.get(shortcut.id);
		if (destination) exact.unshift(destination);
		const strength = exact.length ? 'exact' : 'match';
		if (q.pair) {
			// Never relax a format or reverse a conversion. Editors that list both MIME types
			// may only return the original format, so use named directions and converters.
			const { from, to } = q.pair;
			const direction = `${from.word} to ${to.word}`;
			const matches = search(direction).filter((t) => named(t, direction));
			const converters = tools.filter(
				(t) =>
					(t.id.endsWith('.convert') ||
						(!t.alias && t.title.includes(' to ')) ||
						['media.frames', 'media.extract-audio', 'media.transcribe'].includes(t.id)) &&
					overlaps([from.type], t.accepts) &&
					overlaps(t.produces, [to.type])
			);
			return result([...exact, ...matches, ...converters], strength);
		}

		const terms = q.size
			? q.terms.filter((w) => !/^\d+$/.test(w)).map((w) => w.replace(/^\d+([km]b)$/, '$1'))
			: q.terms;
		const general = terms.join(' ');
		// Size targets aren't file conversions. Preserve specific presets (e.g. a signature)
		// and match arbitrary limits against the input format, not just example numbers.
		const sized = (is: (id: string) => boolean) =>
			tools.filter(
				(t) =>
					is(t.id) &&
					terms.some((w) => {
						const type = formatType(w);
						return type && accepts(t.accepts, type);
					})
			);
		const increase = q.terms.some((w) => w === 'increase' || w === 'increaser');
		// “A photo larger than 2 MB” can be what somebody needs or what they have, but “no larger than” is a limit.
		const larger =
			q.terms.some((w) => w === 'larger' || w === 'bigger') &&
			!q.terms.includes('compress') &&
			!/\b(?:no|not|never|cannot|(?:ca|do|does|is|must|should|wo)n['’]?t)\b/.test(q.text);
		const targets = q.size && (increase || larger) ? sized((id) => id === 'image.increase') : [];
		if (q.size && !(increase && targets.length))
			targets.push(...sized((id) => id.endsWith('.compress')));
		if (targets.length) return result([...exact, ...targets, ...direct], strength);
		const natural = general && general !== q.term ? search(general) : [];
		const hits = [...new Set([...natural, ...direct])];
		if (exact.length) return result([...exact, ...hits], 'exact');
		if (hits.length) {
			// "Remove pages" is stronger than "remove margins" and "page" in separate fields.
			const phrases =
				terms.length > 1
					? hits.filter((t) =>
							t.keywords.some(
								(key) =>
									key.includes(' ') &&
									` ${general} `.includes(` ${words(key.toLowerCase()).join(' ')} `)
							)
						)
					: [];
			const best = phrases[0] ?? hits[0]!;
			const text = [
				best.id,
				best.title,
				best.summary,
				...best.keywords,
				translate?.(best.title),
				translate?.(best.summary)
			].join(' ');
			const all = normalized(text);
			return result(
				[...phrases, ...hits],
				terms.every((w) => all.includes(w)) ? 'match' : 'partial'
			);
		}
		if (!loose || terms.length > 12) return result([]);
		const without = (list: string[]) =>
			toolMatches(taskQuery(list.join(' ')), limit, translate, false).hits;
		// “Maker” or “app” says little. Nor does a name no tool has, such as a brand, when enough is left without it.
		const telling = q.terms.filter((w) => !vague.has(w));
		if (q.size) return result(telling.length < q.terms.length ? without(telling) : [], 'partial');
		const known = telling.filter((w) => search(w).length);
		if (telling.some((w) => formatType(w) && !known.includes(w))) return result([]);
		const rest = known.length > 1 || known.length === telling.length ? known : telling;
		if (rest.length && rest.length < terms.length) {
			const found = without(rest);
			if (found.length) return result(found, 'partial');
		}
		if (rest.length < 3 || rest.length > 8) return result([]);

		// A subject like “notification” may not be named in the tool copy. Recover one
		// missing word only when the remaining task still matches, keeping every format.
		const related = rest.flatMap((word, i) =>
			formatType(word) ? [] : without(rest.filter((_, j) => i !== j))
		);
		return result(related, 'partial');
	}

	return { categoryTools, toolMatches };
}
