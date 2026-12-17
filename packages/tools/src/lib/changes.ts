import { ToolError } from '@tiffin/core';
import { convertCase } from './text';

export const changeTypes = ['feat', 'fix', 'docs', 'refactor', 'test', 'perf', 'style', 'build', 'ci', 'chore', 'revert'] as const;

export function describeChange(type: typeof changeTypes[number], scope: string, words: string, breaking: boolean) {
	if (scope.length > 40 || words.length > 200) throw new ToolError('Use up to 40 characters for the scope and 200 for the description.');
	const area = scope.trim();
	if (area && !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}._/-]*$/u.test(area))
		throw new ToolError('Start the scope with a letter or number. Use dots, dashes, underscores or slashes instead of spaces.');
	const summary = words.trim().replace(/\s+/g, ' ');
	if (/[\p{Cs}\p{Cc}]/u.test(summary)) throw new ToolError('Remove control or incomplete Unicode characters.');
	const slug = convertCase(summary, 'slug');
	if (!/[\p{L}\p{N}]/u.test(slug)) throw new ToolError('Describe the change using at least one word or number.');
	const subject = `${type}${area ? `(${area})` : ''}${breaking ? '!' : ''}: ${summary}`;
	const branch = `${type}/${area ? `${convertCase(area, 'slug')}-` : ''}${slug}`;
	if (new TextEncoder().encode(branch).length > 240) throw new ToolError('Shorten the description or scope to fit a 240-byte branch label.');
	return { subject, branch };
}

export const ignoreTemplates = {
	'Node.js': ['node_modules/', 'dist/', 'coverage/', '*.tsbuildinfo'],
	Python: ['__pycache__/', '*.py[cod]', '.pytest_cache/', '.venv/', 'build/', 'dist/'],
	'Java / Gradle': ['*.class', '.gradle/', 'build/', 'out/'],
	Rust: ['target/', '**/*.rs.bk'],
	'Editor backups': ['*.swp', '*.swo', '*~'],
	macOS: ['.DS_Store', '._*'],
	Windows: ['Thumbs.db', 'Desktop.ini']
};

export type Template = keyof typeof ignoreTemplates;

export function ignoreFile(templates: Template[], extra: string) {
	if (extra.length > 32_000) throw new ToolError('Use at most 32,000 characters of additional rules.');
	if (/[\0\p{Cs}]/u.test(extra)) throw new ToolError('Use plain text without null or incomplete characters.');
	// User rules are order-sensitive (especially after a ! exception). Never sort or rewrite them.
	const seen = new Set(extra.split(/\r?\n/));
	const sections: string[] = [];
	for (const name of templates) {
		const rules = ignoreTemplates[name].filter((rule) => !seen.has(rule));
		for (const rule of rules) seen.add(rule);
		if (rules.length) sections.push([`# ${name}`, ...rules].join('\n'));
	}
	if (extra.trim()) sections.push(extra);
	const text = sections.join('\n\n');
	return text && !text.endsWith('\n') ? text + '\n' : text;
}
