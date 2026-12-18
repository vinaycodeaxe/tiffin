import { expect, it } from 'vitest';
import { phrase, renderMessage, ToolError } from '../src';

it('keeps raw values out of language lookups across worker and language changes', () => {
	const name = 'Tools {line} $& <em>.json';
	const error = new ToolError(
		phrase('Problem in {name}, line {line}.', { name, line: 3 }),
		phrase('Expected {thing}.', { thing: phrase('a number') })
	);
	const description = structuredClone(error.description);
	const translations: Record<string, string> = {
		'Problem in {name}, line {line}.': 'Zeile {line} in {name}.',
		'Expected {thing}.': 'Erwartet: {thing}.',
		'a number': 'eine Zahl',
		[name]: 'not a label'
	};
	expect(renderMessage(description, (key) => translations[key] ?? key)).toBe(
		`Zeile 3 in ${name}. Erwartet: eine Zahl.`
	);
	expect(renderMessage(description)).toBe(`Problem in ${name}, line 3. Expected a number.`);
	expect(error.message).toBe(`Problem in ${name}, line 3.`);
});
