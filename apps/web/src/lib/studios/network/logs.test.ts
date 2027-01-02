import { anything, find } from '@tiffin/tools/security/evtx/find';
import { openLogs } from '@tiffin/tools/security/evtx/open';
import { writeLog } from '@tiffin/tools/security/evtx/sample';
import { expect, it } from 'vitest';
import { sought } from './log-words';
import { together } from './together';

const file = (name: string, text: string) => ({ name, type: '', blob: new File([text], name) });

it('keeps the logs of two computers with the same name and size, and drops one chosen twice', async () => {
	const long = 'x'.repeat(200_000);
	const [mine, again, other] = [`${long}a`, `${long}a`, `${long}b`].map((text) =>
		file('Security.evtx', text)
	);
	expect(await together([mine!], [again!, other!, other!])).toEqual([mine, other]);
	expect(await together([mine!], [file('System.evtx', `${long}a`)])).toHaveLength(2);
	// A file that's gone says so when it's read.
	const gone = { ...file('Security.evtx', `${long}a`), blob: new Blob([`${long}a`]) };
	gone.blob.slice = () => {
		throw new DOMException('', 'NotReadableError');
	};
	expect(await together([mine!], [gone])).toEqual([mine, gone]);
});

it('finds an event again by a value with quotes', async () => {
	const command = '"C:\\Windows\\system32\\cmd.exe" /c whoami';
	const wide = [...command].flatMap((letter) => [letter.charCodeAt(0), 0]);
	const event = {
		time: Date.UTC(2026, 0, 1),
		id: 4688,
		source: ['Microsoft-Windows-Security-Auditing', '54849625-5478-4994-a5ba-3e3b0328c30d'] as [
			string,
			string
		],
		channel: 'Security',
		fields: [['CommandLine', { type: 1, bytes: wide }]] as [
			string,
			{ type: number; bytes: number[] }
		][]
	};
	const { log } = await openLogs([{ name: 'a.evtx', blob: writeLog([event]) }], { most: 100 });
	expect(await find(log, { ...anything, text: sought(command) })).toHaveLength(1);
	expect(sought('S-1-5-18')).toBe('"S-1-5-18"');
});
