import { ToolError } from '@tiffin/core';
import { htmlDecode } from './codec';
import type { Lang } from './format';

type Block =
	| { kind: 'heading' | 'paragraph' | 'code' | 'strong'; text: string }
	| { kind: 'swatch'; label: string; hex: string }
	| { kind: 'value'; label: string; text: string };

/** Only data for a fixed set of views. No DOM parser, element names, attributes or style rules cross this boundary. */
export function staticPreview(lang: Lang, source: string): Block[] {
	if (source.length > 16_384) throw new ToolError('Use up to 16,384 characters for static preview.');
	if (/\p{Cs}/u.test(source)) throw new ToolError('Replace the incomplete Unicode character.');
	const text = source.trim();
	if (!text) throw new ToolError('Enter some text or choose an example.');
	const blocks: Block[] = [];
	if (lang === 'html') {
		const tag = /\s*<(h1|h2|p|code|strong)>([^<]*)<\/\1>/iy;
		while (tag.lastIndex < text.length) {
			const m = tag.exec(text);
			if (!m) throw new ToolError('Use only h1, h2, p, strong or code blocks with plain text and no attributes or nested tags.');
			const name = m[1]!.toLowerCase();
			const value = htmlDecode(m[2]!);
			if (/\p{Cs}/u.test(value)) throw new ToolError('Invalid Unicode character reference.');
			blocks.push({
				kind: name === 'p' ? 'paragraph' : name === 'strong' || name === 'code' ? name : 'heading',
				text: value
			});
		}
	} else if (lang === 'css') {
		const body = /^(?:[.#]?[a-z][\w-]*|\*)\s*\{([^{}]*)\}$/i.exec(text)?.[1] ?? text;
		for (const line of body.split(';')) {
			if (!line.trim()) continue;
			const m = /^\s*(color|background-color|border-color)\s*:\s*#([a-f0-9]{3}|[a-f0-9]{6})\s*$/i.exec(line);
			if (!m) throw new ToolError('Use one simple rule with only color, background-color or border-color in #rgb or #rrggbb.');
			const digits = m[2]!;
			const rgb = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
			blocks.push({ kind: 'swatch', label: m[1]!, hex: `#${rgb.toLowerCase()}` });
		}
		if (!blocks.length) throw new ToolError('Add at least one hex colour declaration.');
	} else if (lang === 'json') {
		let data: unknown;
		try {
			data = JSON.parse(text);
		} catch (e) {
			if (!(e instanceof SyntaxError)) throw e;
			throw new ToolError('Invalid JSON. Use Format code to locate the problem.');
		}
		if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ToolError('Use one flat JSON object.');
		for (const [label, value] of Object.entries(data)) {
			if (value !== null && typeof value === 'object') throw new ToolError('Use one flat JSON object without nested objects or arrays.');
			blocks.push({ kind: 'value', label, text: JSON.stringify(value) });
		}
		if (!blocks.length) throw new ToolError('Add a property to see its value.');
	} else {
		return [{ kind: 'code', text: source }];
	}
	if (blocks.length > 80) throw new ToolError('Preview up to 80 blocks, colours or properties.');
	return blocks;
}
