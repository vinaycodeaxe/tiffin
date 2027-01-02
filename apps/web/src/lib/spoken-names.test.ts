import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { expect, it } from 'vitest';

/** A part of a component, or of the code in it. */
interface Node {
	type: string;
	start: number;
	name?: string;
	attributes?: Node[];
	fragment?: { nodes: Node[] };
	expression?: Node;
	callee?: Node;
	arguments?: Node[];
	value?: unknown;
}
interface Control {
	start: number;
	/** The words on it, or on the label around it. */
	shows: string[];
	/** The texts in its aria-label. */
	says: string[];
}

const isNode = (value: unknown): value is Node =>
	typeof value === 'object' && value !== null && 'type' in value;
const inside = (node: Node) => Object.values(node).flat().filter(isNode);

/** The English text in tr('…'). */
function textOf({ callee, arguments: args }: Node): string[] {
	const [text] = args ?? [];
	return callee?.name === 'tr' && text?.type === 'Literal' ? [String(text.value)] : [];
}
const textsIn = (node: Node): string[] => [...textOf(node), ...inside(node).flatMap(textsIn)];

/** What a label can name: the first of these in it. */
const NAMED = ['button', 'input', 'meter', 'output', 'progress', 'select', 'textarea'];
const PRESSED = ['a', 'button', 'summary'];
const FILLED = ['input', 'select', 'textarea'];

/** Its own words, not those that are there only at times. */
const wordsOn = (node: Node): string[] =>
	(node.fragment?.nodes ?? []).flatMap((child) => {
		if (child.type === 'ExpressionTag') return textOf(child.expression!);
		return child.type === 'RegularElement' && !FILLED.includes(child.name!) ? wordsOn(child) : [];
	});

/** Everything that shows words and has a name of its own. */
function controls(node: Node, label: string[] = []): Control[] {
	const get = (name: string) => node.attributes?.find((attribute) => attribute.name === name);
	const name = get('aria-label') ?? get('ariaLabel');
	let shows: string[] = [];
	if (node.type === 'Component') {
		const words = get('label');
		shows = [...wordsOn(node), ...(words ? textsIn(words) : [])];
		if (node.name === 'CopyButton' && !words) shows = ['Copy'];
	} else if (PRESSED.includes(node.name!)) shows = wordsOn(node);
	else if (FILLED.includes(node.name!)) shows = label;
	// Signs such as A+ aren't words that anyone would say.
	shows = shows.filter((text) => /\p{L}{2}/u.test(text));
	const around = node.name === 'label' ? wordsOn(node) : label;
	return [
		...(name && shows.length ? [{ start: node.start, shows, says: textsIn(name) }] : []),
		...inside(node).flatMap((child) => controls(child, around))
	];
}

const components = readdirSync('src', { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.svelte'))
	.map((file) => {
		const source = readFileSync(`src/${file}`, 'utf8');
		const { fragment } = parse(source, { modern: true });
		const line = (start: number) => `${file}:${source.slice(0, start).split('\n').length}`;
		return { root: fragment as unknown as Node, line };
	});

it('gives a label’s name to its control, not to the value shown beside it', () => {
	const is = ({ type, name }: Node, ...names: string[]) =>
		type === 'RegularElement' && names.includes(name!);
	const first = (node: Node): Node | undefined =>
		is(node, ...NAMED) ? node : inside(node).map(first).find(Boolean);
	const labels = (node: Node): Node[] =>
		is(node, 'label') ? [node] : inside(node).flatMap(labels);
	const wrong = components.flatMap(({ root, line }) =>
		labels(root)
			.filter((label) => first(label)?.name === 'output')
			.map(({ start }) => line(start))
	);
	expect(wrong, 'use <span> for the value: a slider after <output> has no name').toEqual([]);
});

// People who control the page by voice say the words that they see. Two texts that are translated separately often don't
// fit together: “Clear” and “Clear saved notes” were “Leeren” and “Gespeicherte Notizen löschen”.
it('calls every control what it shows, in every language', () => {
	const read = (path: string) => readFileSync(`src/${path}`, 'utf8');
	const packs = readdirSync('src/lib/i18n/locales').map((file) => ({
		language: file.slice(0, -5),
		pack: JSON.parse(read(`lib/i18n/locales/${file}`)) as Record<string, string>
	}));
	const wrong: string[] = [];
	let found = 0;
	for (const { root, line } of components)
		for (const { start, shows, says } of controls(root)) {
			found++;
			for (const { language, pack } of packs) {
				const plain = (texts: string[]) =>
					texts
						.map((text) => pack[text] ?? text)
						.join(' ')
						.toLocaleLowerCase(language)
						.replace(/\{\w+\}|[\p{P}\p{S}]/gu, ' ')
						.replace(/\s+/g, ' ')
						.trim();
				const name = plain(says);
				for (const text of shows)
					if (!name.includes(plain([text])))
						wrong.push(`${line(start)} (${language}) shows “${text}”`);
			}
		}
	expect(wrong, `begin the name with the word itself: aria-label="{tr('Clear')}: {title}"`).toEqual(
		[]
	);
	expect(found).toBeGreaterThan(20);
});
