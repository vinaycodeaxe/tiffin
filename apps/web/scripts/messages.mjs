#!/usr/bin/env node
// The build never consumes a second copy of the English UI. Recreate the translator's inventory
// from the same templates, tool/recipe schema, option labels and message constructors as the app.
import { createHash } from 'node:crypto';
import { globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse } from 'svelte/compiler';
import ts from 'typescript-eslint';
import { createServer } from 'vite';
import { guideCopy } from '../src/lib/i18n/guide.ts';
import { hasTranslation } from '../src/lib/i18n/tool-pages.ts';
import { slugify } from '../src/lib/slug.ts';
import { placeholderTools } from './budget-placeholders.mjs';

const messages = new Set();
const compile = process.argv[2] === '--build';
const output = '.svelte-kit/tiffin';
// Only literal tr() calls and prerendered guides can bypass a string lookup. Anything also used
// indirectly (including worker messages) keeps its exact English key in the on-demand index.
const dynamic = new Set();
const bindings = new Map();
const guides = new Map();
// Titles for search engines, and the names of their tools. Search engines read the English pages, so a language can leave
// such a title out unless the page has an address in that language: the browser's tab then shows the tool's name.
const optional = new Map();
const direct = new WeakSet();
let calls;
const literals = new Set([
	'Tiffin',
	'WebP',
	'SQLite',
	'PostgreSQL',
	'MySQL',
	'MariaDB',
	'JavaScript',
	'TypeScript',
	'Markdown',
	'GraphQL',
	'BigQuery',
	'Vue',
	'Swift',
	'Kotlin',
	'Java',
	'Rust',
	'Python',
	'JSON',
	'Oracle PL/SQL',
	'SQL Server (T-SQL)',
	'Snowflake',
	'Spark',
	'Trino / Presto',
	'Redshift',
	'/icons/',
	'Base64',
	'Base32',
	'Hex',
	'WebM',
	'H.264',
	'Gzip',
	'ZipCrypto',
	'Corner Club',
	'LinkedIn',
	'Blacklight',
	'example.com',
	'www.example.com',
	'Wi-Fi',
	'Aa',
	'esc',
	'px',
	'km',
	'.gitignore',
	'@daily',
	'crypto.getRandomValues',
	"connect-src 'self'",
	'ax² + bx + c = 0',
	'eyJhbGciOi…',
	'yourname@okbank',
	'[x]'
]);
function isCopy(text) {
	return (
		typeof text === 'string' &&
		/[a-z]/.test(text.replace(/\{[a-zA-Z]\w*\}/g, '')) &&
		!literals.has(text)
	);
}
function add(text) {
	if (typeof text !== 'string') return;
	text = text.trim();
	if (isCopy(text)) {
		messages.add(text);
		dynamic.add(text);
	}
}

function collect(node) {
	if (!node) return;
	if (node.type === 'Literal') add(node.value);
	if (node.type === 'TemplateLiteral' && !node.expressions.length) add(node.quasis[0].value.cooked);
	if (node.type === 'ConditionalExpression') {
		collect(node.consequent);
		collect(node.alternate);
	}
	if (node.type === 'LogicalExpression') collect(node.right);
}

const fields = new Set([
	'label',
	'title',
	'summary',
	'help',
	'hint',
	'message',
	'warning',
	'error',
	'note',
	'body',
	'sub',
	'q',
	'a',
	'task',
	'why',
	'use',
	'tagline'
]);
const copyAttributes = new Set([
	'aria-label',
	'aria-description',
	'aria-valuetext',
	'title',
	'alt',
	'placeholder',
	'label',
	'heading',
	'hint',
	'help',
	'ariaLabel'
]);
const unmarked = [];
function visit(node, file) {
	if (!node || typeof node !== 'object') return;
	if (Array.isArray(node)) {
		node.forEach((item) => visit(item, file));
		return;
	}
	if (compile && node.type === 'Property' && node.key.name === 'seo') return; // read from the live catalogue below
	if (compile && node.type === 'Literal' && typeof node.value === 'string' && !direct.has(node))
		dynamic.add(node.value.trim());
	if (node.type === 'TemplateLiteral' && !node.expressions.length)
		dynamic.add(node.quasis[0].value.cooked?.trim());
	if (node.type === 'Fragment' || (node.type === 'Attribute' && copyAttributes.has(node.name))) {
		const children = node.nodes ?? node.value;
		if (Array.isArray(children))
			for (const child of children) {
				if (child.type !== 'Text') continue;
				const text = child.data.trim();
				if (/[a-z]{2,}/.test(text) && !literals.has(text) && !/^https?:/.test(text))
					unmarked.push(`${file}: ${text}`);
			}
	}
	if (node.type === 'ArrayExpression' && /business-docs|daily-money/.test(file))
		node.elements.forEach(collect);
	if (node.type === 'Property' && file === 'lib/cron.ts' && node.key.name === 'name') {
		collect(node.value);
		if (typeof node.value.value === 'string')
			add(node.value.value[0].toUpperCase() + node.value.value.slice(1));
	}
	if (node.type === 'Property' && fields.has(node.key.name)) collect(node.value);
	if (node.type === 'NewExpression' && /Error$/.test(node.callee.name)) {
		collect(node.arguments[node.callee.name === 'OfficeError' ? 1 : 0]);
		if (node.callee.name === 'ToolError') collect(node.arguments[1]);
	}
	if (node.type === 'CallExpression') {
		const name = node.callee.name ?? node.callee.property?.name;
		const first = node.arguments[0];
		if (
			calls &&
			node.callee.name === 'tr' &&
			first?.type === 'Literal' &&
			isCopy(first.value) &&
			first.value === first.value.trim() &&
			node.arguments.length <= 2
		) {
			messages.add(first.value);
			direct.add(first);
			calls.push([node.arguments.at(-1).end, first.value, node.arguments.length]);
		} else if (
			['tr', 'phrase', 'uiLabel', 'onreject', 'onLog', 'log', 'fail', 'stop'].includes(name)
		)
			collect(node.arguments[0]);
		if (name === 'problem') collect(node.arguments[1]);
		if (name === 'progress') collect(node.arguments[1] ?? node.arguments[0]);
		if (file === 'lib/pii.ts' && name === 'add') collect(node.arguments[0]);
		if (name === 'details' && file === 'lib/business-docs.ts')
			for (const argument of node.arguments.slice(1)) add(argument.value?.toLowerCase());
	}
	if (
		node.type === 'AssignmentExpression' &&
		/(?:error|notice|status|message|problem|warning)$/i.test(node.left.name)
	)
		collect(node.right);
	for (const [key, child] of Object.entries(node)) {
		if (!['loc', 'range', 'metadata', 'comments', 'tokens'].includes(key)) visit(child, file);
	}
}

for (const dir of ['src', '../../packages/core/src', '../../packages/tools/src']) {
	for (const path of globSync('**/*.{ts,svelte}', { cwd: dir })) {
		const file = path.replaceAll('\\', '/');
		if (/\.(test|spec|d)\.ts$|^service-worker\/|(?:^|\/)meta\.ts$/.test(file)) continue;
		const source = readFileSync(`${dir}/${file}`, 'utf8');
		if (file.endsWith('.svelte')) {
			const root = parse(source, { modern: true });
			if (
				compile &&
				root.instance?.content.body.some(
					(n) =>
						n.type === 'ImportDeclaration' &&
						n.source.value === '#lib/i18n/messages.svelte.js' &&
						n.specifiers.some((s) => s.local.name === 'tr')
				)
			) {
				calls = [];
				bindings.set(file, { hash: createHash('sha256').update(source).digest('hex'), calls });
			}
			visit(root.instance?.content, file);
			visit(root.module?.content, file);
			visit(root.fragment, file);
			calls = undefined;
		} else {
			visit(ts.parser.parseForESLint(source, { sourceType: 'module' }).ast, file);
		}
	}
}

// Read the actual catalogue: some tools, options and guide steps are generated.
const server = await createServer({
	configFile: false,
	server: { middlewareMode: true },
	optimizeDeps: { noDiscovery: true }
});
let locales;
try {
	({ locales } = await server.ssrLoadModule('/src/lib/i18n/languages.ts'));
	const { tools, catalogueTools, CATEGORIES, starterRecipes } =
		await server.ssrLoadModule('@tiffin/tools');
	if (compile) {
		// Precompute the projection: importing the authoring modules just to strip guides at run
		// time would still download every guide a second time on search or offline installation.
		const extra = placeholderTools(Number(process.env.BUDGET_EXTRA_TOOLS) || 0);
		const metadata = catalogueTools([...tools, ...extra]);
		const { packDownloads } = await server.ssrLoadModule('@tiffin/tools/catalogue');
		const steps = metadata.filter(({ kind }) => kind === 'transform');
		mkdirSync(output, { recursive: true });
		writeFileSync(`${output}/steps.json`, JSON.stringify({ tools: steps, CATEGORIES }));
		writeFileSync(
			`${output}/catalogue.json`,
			JSON.stringify({ tools: metadata, CATEGORIES, starterRecipes, packDownloads })
		);
	}
	for (const category of CATEGORIES) {
		add(category.title);
		add(category.blurb);
	}
	for (const tool of tools) {
		// Every heading is searchable in every language, even an all-caps one like OCR PDF.
		messages.add(tool.title);
		dynamic.add(tool.title);
		add(tool.summary);
		add(tool.textInput?.placeholder);
		add(tool.quick?.label);
		tool.quick?.choices.forEach((choice) => add(choice.label));
		for (const param of tool.params) {
			add(param.label);
			add(param.help);
			add(param.placeholder);
			param.options?.forEach((o) => add(o.label));
		}
		if (tool.seo.title && !hasTranslation(slugify(tool.title)))
			optional.set(tool.seo.title, tool.title);
		const guide = guideCopy(tool.seo);
		guides.set(tool.id, guide);
		for (const text of guide) if (isCopy(text.trim())) messages.add(text.trim());
	}
	for (const recipe of starterRecipes) {
		add(recipe.name);
		add(recipe.description);
		add(recipe.audience);
	}
	const units = await server.ssrLoadModule('@tiffin/tools/lib/units');
	for (const category of units.CATEGORIES) for (const unit of category.units) add(unit.label);
	const catalog = (name) => server.ssrLoadModule(`@tiffin/tools/lib/${name}`);
	const { WEEKDAYS, MONTHS } = await catalog('dates');
	const { roleNames, presets, formats } = await catalog('application');
	const { alphabetNames } = await catalog('writing');
	const { KINDS } = await catalog('text-kinds');
	const { harmonies } = await catalog('design-palette');
	const { stateNames } = await catalog('component-css');
	const { CURRENCIES, STATES } = await catalog('invoice');
	const { scripts } = await catalog('unicode');
	const { increments, parseVersion } = await catalog('semver');
	const { PERIODS } = await catalog('finance');
	[
		...WEEKDAYS,
		...MONTHS,
		...Object.values(roleNames),
		...Object.values(presets),
		...Object.values(formats),
		...alphabetNames,
		...KINDS,
		...Object.keys(harmonies),
		...Object.values(stateNames),
		...CURRENCIES.map((c) => c.major[1]),
		...STATES.map((s) => s.name),
		...scripts.map((s) => s.name),
		...Object.keys(increments(parseVersion('1.0.0'))),
		...Object.keys(PERIODS)
	].forEach(add);
} finally {
	await server.close();
}
for (const pack of JSON.parse(readFileSync('../../packages/tools/src/ai/packs.json', 'utf8'))) {
	add(pack.title);
	add(pack.summary);
}
for (const entry of JSON.parse(readFileSync('src/lib/copyleft.json', 'utf8'))) add(entry.note);
const requireFromTools = createRequire(
	new URL('../../../packages/tools/package.json', import.meta.url)
);
const { translations } = requireFromTools('@zxcvbn-ts/language-en');
for (const group of Object.values(translations)) Object.values(group).forEach(add);

const keys = [...messages].sort();
const inventory = Object.fromEntries(keys.map((text) => [text, text]));
const placeholders = (text) => (text.match(/\{[a-zA-Z]\w*\}/g) ?? []).sort().join(' ');
if (unmarked.length) throw new Error(`Untranslated template copy:\n${unmarked.join('\n')}`);
if (['--check', '--build', '--dev'].includes(process.argv[2])) {
	const emit = process.argv[2] !== '--check';
	const dir = 'src/lib/i18n/locales';
	const expected = locales
		.filter((code) => code !== 'en')
		.map((code) => `${code}.json`)
		.sort();
	const actual = readdirSync(dir)
		.filter((file) => file.endsWith('.json'))
		.sort();
	if (actual.join() !== expected.join())
		throw new Error(`Expected language packs: ${expected.join(', ')}`);
	const names = compile ? keys.filter((k) => dynamic.has(k)) : keys;
	const ordered = compile ? [...names, ...keys.filter((k) => !dynamic.has(k))] : keys;
	const slots = new Map(ordered.map((key, i) => [key, i]));
	const schema = createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
	const hashes = {};
	if (emit) {
		mkdirSync(`${output}/languages`, { recursive: true });
		const edits = {};
		const reachable = new Set(names);
		for (const texts of guides.values()) for (const text of texts) reachable.add(text.trim());
		for (const [file, { hash, calls }] of bindings) {
			for (const [, key] of calls) reachable.add(key);
			const inserts = calls
				.filter(([, key]) => !dynamic.has(key))
				.map(([at, key, args]) => [at, slots.get(key), args === 1])
				.sort(([a], [b]) => b - a);
			if (inserts.length) edits[file] = { hash, inserts };
		}
		const unbound = keys.filter((key) => !reachable.has(key));
		if (unbound.length) throw new Error(`Unbound language keys: ${unbound.join(', ')}`);
		writeFileSync(`${output}/language-slots.json`, JSON.stringify(edits));
	}
	for (const file of expected) {
		const pack = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
		for (const [title, name] of optional) pack[title] ??= pack[name];
		const extra = Object.keys(pack).filter((key) => !messages.has(key));
		const invalid = keys.filter(
			(key) =>
				!Object.hasOwn(pack, key) ||
				typeof pack[key] !== 'string' ||
				!pack[key].trim() ||
				placeholders(key) !== placeholders(pack[key])
		);
		if (invalid.length || extra.length)
			throw new Error(
				`${file}: ${invalid.length} missing, empty or malformed; ${extra.length} extra.\n` +
					[...invalid, ...extra].slice(0, 10).join('\n')
			);
		if (emit) {
			const values = ordered.map((key) => pack[key]);
			const locale = file.slice(0, -5);
			const json = JSON.stringify({ schema, locale, values });
			hashes[locale] = createHash('sha256').update(json).digest('base64');
			writeFileSync(`${output}/languages/${file}`, json);
		}
	}
	if (emit) {
		const guideSlots = Object.fromEntries(
			[...guides].map(([id, texts]) => [id, texts.map((text) => slots.get(text.trim()) ?? -1)])
		);
		const index = JSON.stringify({ schema, count: ordered.length, names, guideSlots, hashes });
		writeFileSync(`${output}/languages/keys.json`, index);
		console.log(
			`${names.length} exact lookup keys; ${keys.length - names.length} indexed directly`
		);
	}
	console.log(`${expected.length} complete language packs`);
} else if (process.argv[2]) {
	writeFileSync(process.argv[2], JSON.stringify(inventory, null, '\t') + '\n');
}
console.log(`${messages.size} interface messages`);
