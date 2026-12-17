import Papa from 'papaparse';
import { expect, it } from 'vitest';
import { maskData, maskDocument } from '../src/security/mask';

it('masks by CSV position, preserves quoted newlines, empty fields and Unicode, and forgets labels between exports', async () => {
	const doc = maskDocument('\uFEFFid,email,note,email,last\r\n001,a@x,"one, two",keep,\r\n002,b@x,"three\nfour",=SUM(A1),\r\n003,a@x,नमस्ते,also,\r\n', 'csv');
	const exportCopy = () => maskData(doc, new Map([['1', 'replace'], ['0', 'drop']]));
	const result = await exportCopy();
	const rows = Papa.parse<string[]>(await result.file.blob.text(), { skipEmptyLines: true }).data;
	expect(rows[0]).toEqual(['email', 'note', 'email', 'last']);
	expect(rows[1]).toEqual([expect.stringMatching(/^MASK-/), 'one, two', 'keep', '']);
	expect(rows[2]).toEqual([expect.not.stringMatching(/^a@x|b@x$/), 'three\nfour', "'=SUM(A1)", '']);
	expect(rows[3]).toEqual([rows[1]![0], 'नमस्ते', 'also', '']);
	expect(rows[2]![0]).not.toBe(rows[1]![0]);
	expect(result).toMatchObject({ rows: 3, protectedCells: 1 });
	expect((await exportCopy()).copy).not.toContain(rows[1]![0]!);
});

it('distinguishes literal dotted names and nested paths; keeps unrelated JSON types, numbers and row count', async () => {
	const doc = maskDocument(String.raw`[
		{"profile":{"email":"Test","ok":true},"profile.email":"do not keep","items":[{"city":"Paris"}],"n":9007199254740993},
		{"profile":{"email":"\u0054est","ok":false},"profile.email":"other","__proto__":2}
	]`, 'json');
	const out = await maskData(doc, new Map([
		['$[*].profile.email', 'replace'], ['$[*]["profile.email"]', 'drop'], ['$[*].items[*].city', 'drop']
	]));
	expect(out.rows).toBe(2);
	expect(out.copy).not.toMatch(/Test|profile\.email|Paris/);
	expect(out.copy).toContain('9007199254740993');
	const json = JSON.parse(await out.file.blob.text());
	expect(json[0].profile.email).toMatch(/^MASK-/);
	expect(json[1].profile.email).toEqual(json[0].profile.email);
	expect(json[0].profile.ok).toBe(true);
	expect(json[1].profile.ok).toBe(false);
	expect(json[0].items).toEqual([{}]);
	expect(json[1].__proto__).toBe(2);
});

it('keeps primitive array lengths and treats strings, numbers and booleans separately', async () => {
	const doc = maskDocument('{"values":[1,"1",true,null,10e-1,1.0,9007199254740992,9007199254740993],"keep":[1,null,"001"]}', 'json');
	await expect(maskData(doc, new Map([['$.values[*]', 'drop']]))).rejects.toThrow(/Array/);
	const out = await maskData(doc, new Map([['$.values[*]', 'replace']]));
	const { values, keep } = JSON.parse(out.copy);
	expect(keep).toEqual([1, null, '001']);
	expect(values).toHaveLength(8);
	expect(new Set(values)).toHaveLength(6);
	expect(values[0]).toBe(values[4]);
	expect(values[0]).toBe(values[5]);
	expect(values[6]).not.toBe(values[7]);
});

it('refuses empty, malformed or ambiguous data and invalid field choices', async () => {
	for (const input of ['x,y\n1', 'x,y\n1,"unterminated', 'x,y\n1,a"b', 'x,y\na,b\r\n1,2', '', 'heading']) expect(() => maskDocument(input, 'csv')).toThrow();
	for (const input of ['{', '[{"a":1,"\\u0061":2}]', '[{"a":2},{"a":[]}]', 'null']) expect(() => maskDocument(input, 'json')).toThrow();
	const doc = maskDocument('a,b\n1,2', 'csv');
	await expect(maskData(doc, new Map([['0', 'drop'], ['1', 'drop']]))).rejects.toThrow(/Keep/);
	await expect(maskData(doc, new Map([['3', 'replace']]))).rejects.toThrow(/listed/);
});
