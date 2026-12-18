// Placeholder tools for scripts/budget-growth.mjs: metadata of a real tool's size and variety (description,
// steps, answers, params), generated at build time and inlined as data, like real tools' metadata.

// Varied, unique made-up words, so placeholders compress like real descriptions: repetitive text would
// gzip to almost nothing and hide the growth this measures. Seeded, so every build makes the same ones.
let seed = 0x2f6b9d1;
const rand = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const SYLLABLES =
	'ba ke lo mi nu ra se ti vo za pre dra mon sel tur ink ost ula ven qui phe gro bli cas dun fel hop jav kre lum'.split(
		' '
	);
const word = () =>
	Array.from(
		{ length: 2 + Math.floor(rand() * 3) },
		() => SYLLABLES[Math.floor(rand() * SYLLABLES.length)]
	).join('');
/** @param {number} n */
const words = (n) => Array.from({ length: n }, word).join(' ');

/**
 * @param {number} count
 * @returns {import('@tiffin/core').ToolDefinition[]}
 */
export function placeholderTools(count) {
	seed = 0x2f6b9d1;
	return Array.from({ length: count }, (_, i) => ({
		id: `budget.placeholder-${i + 1}`,
		version: 1,
		title: `Placeholder ${word()} ${i + 1}`,
		summary: `${words(12)}.`,
		category: /** @type {const} */ ('utility'),
		keywords: Array.from({ length: 8 }, word),
		icon: 'file',
		kind: /** @type {const} */ ('transform'),
		accepts: ['text/plain'],
		produces: ['text/plain'],
		batch: /** @type {const} */ ('map'),
		env: /** @type {const} */ ('worker'),
		params: [
			{
				id: 'mode',
				label: 'Mode',
				type: /** @type {const} */ ('select'),
				default: 'a',
				options: [
					{ value: 'a', label: 'First option' },
					{ value: 'b', label: 'Second option' }
				]
			},
			{
				id: 'keep',
				label: 'Keep the original',
				type: /** @type {const} */ ('boolean'),
				default: true
			}
		],
		seo: {
			answer: `${words(40)}.`,
			steps: [`${words(10)}.`, `${words(9)}.`, `${words(11)}.`],
			limits: [`${words(12)}.`],
			faq: [
				{ q: `${words(8)}?`, a: `${words(25)}.` },
				{ q: `${words(7)}?`, a: `${words(20)}.` }
			]
		}
	}));
}
