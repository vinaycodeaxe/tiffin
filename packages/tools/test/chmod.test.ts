import { describe, expect, it } from 'vitest';
import { lettersOf, notesOn, numberFor, numberOf, readCommand, readLetters, readNumber, SETGID, SETUID, STICKY, USUAL, wordsOf } from '../src/dev/chmod';

const run = (command: string, before = 0o644, isFolder = false) => numberOf(readCommand(`chmod ${command}`, before, isFolder).mode);

describe('chmod', () => {
	it('writes every mode as a number and as letters, and reads both back', () => {
		for (let mode = 0; mode <= 0o7777; mode++) {
			expect(readNumber(numberOf(mode))).toBe(mode);
			expect(readLetters(lettersOf(mode))).toEqual({ mode });
			expect(readCommand(`chmod ${wordsOf(mode)} x`, 0o7777, false).mode).toBe(mode);
		}
		expect([0o755, 0o644, 0o4755, 0o2664, 0o1777, 0o1000].map(lettersOf)).toEqual(['rwxr-xr-x', 'rw-r--r--', 'rwsr-xr-x', 'rw-rwSr--', 'rwxrwxrwt', '--------T']);
		expect([readNumber('0755'), readNumber(' 0o755 '), readNumber('00755'), readNumber('7')]).toEqual([0o755, 0o755, 0o755, 7]);
		for (const wrong of ['', '789', '75x', '77777', '-1', '7 5 5']) expect(() => readNumber(wrong), wrong).toThrow('three or four digits');
	});
	it('reads a line of ls -l', () => {
		expect(readLetters('drwxr-sr-x  5 asha  staff  160 Jan  2 10:00 src')).toEqual({ mode: 0o2755, isFolder: true });
		expect(readLetters('-rw-------@ 1 asha  staff  411 Jan  2 10:00 id_ed25519')).toEqual({ mode: 0o600, isFolder: false });
		for (const wrong of ['', 'rwx', 'rwxrwxrw', 'rwxrwxrws', 'xwrxwrxwr', 'rwxr-xr-xx']) expect(() => readLetters(wrong), wrong).toThrow('nine letters');
	});
	it('applies changes in letters', () => {
		expect(run('u+x script.sh')).toBe('744');
		expect(run('+x script.sh')).toBe('755');
		// Without saying whom it's for, the group and others don't get the right to write.
		expect(run('+w x', 0o444)).toBe('644');
		expect(run('a+w x', 0o444)).toBe('666');
		expect(run('go-rwx x')).toBe('600');
		expect(run('-w x')).toBe('444');
		expect(run('u=rwx,g=rx,o= x')).toBe('750');
		expect(run('g=u x')).toBe('664');
		expect(run('u+x-w x')).toBe('544');
		expect(run('a+X x')).toBe('644');
		expect(run('a+X x', 0o644, true)).toBe('755');
		expect(run('u+s,g+s,+t x', 0o755)).toBe('7755');
		expect(run('g=rx x', 0o2775, true)).toBe('2755');
		expect(run('g=rx x', 0o2775)).toBe('755');
	});
	it('takes setuid and setgid from a folder only where Linux does', () => {
		expect(['755', '0755', '00755', '1755', '4755', '02755'].map((number) => run(`${number} d`, 0o2775, true))).toEqual(['2755', '2755', '755', '3755', '6755', '2755']);
		expect(run('755 f', 0o6775)).toBe('755');
		// What the page offers once somebody took them away has to work there, too.
		for (let mode = 0; mode <= 0o7777; mode++) {
			const lost = (SETUID | SETGID | STICKY) & ~mode;
			for (const command of [numberFor(mode, lost), wordsOf(mode, 'x', lost)]) expect(run(`${command} d`, 0o7777, true), command).toBe(numberOf(mode));
		}
		expect([numberFor(0o775), numberFor(0o775, SETGID), numberFor(0o2775, SETUID), numberFor(0o777, STICKY)]).toEqual(['775', '00775', '02775', '777']);
		expect([wordsOf(0o775, 'x', SETGID), wordsOf(0o777, 'x', STICKY)]).toEqual(['ug=rwx,o=rx,g-s', 'a=rwx,-t']);
	});
	it('keeps the rest of a command', () => {
		expect(readCommand('$ sudo  chmod -R --verbose 0750 "My folder" b', 0, false)).toEqual({ mode: 0o750, written: '0750', start: 'sudo chmod -R --verbose', names: '"My folder" b', isChange: false });
		expect(readCommand('u+x', 0o644, false)).toEqual({ mode: 0o744, written: 'u+x', start: 'chmod', names: '', isChange: true });
		expect(readCommand('a+rX /srv/www', 0o640, true)).toMatchObject({ mode: 0o755, names: '/srv/www' });
		expect(readCommand('chmod -x a', 0o755, false)).toEqual({ mode: 0o644, written: '-x', start: 'chmod', names: 'a', isChange: true });
		expect(readCommand('chmod -rw,u+r a', 0o666, false).mode).toBe(0o422);
		expect(readCommand('chmod -v -- -w a', 0o640, false)).toEqual({ mode: 0o440, written: '-w', start: 'chmod -v --', names: 'a', isChange: true });
		expect(readCommand('chmod 644', 0, false)).toEqual({ mode: 0o644, written: '644', start: 'chmod', names: '', isChange: false });
		for (const wrong of ['', 'chmod', 'ls -l', 'chmod u+y a', 'chmod 999 a', 'chmod u a', 'chmod --reference=a b', 'chmod , a']) expect(() => readCommand(wrong, 0, false), wrong).toThrow();
		expect([wordsOf(0o755), wordsOf(0o666), wordsOf(0o4750), wordsOf(0o1777), wordsOf(0), wordsOf(0o750, 'X')]).toEqual(['u=rwx,go=rx', 'a=rw', 'u=rwxs,g=rx,o=', 'a=rwx,+t', 'a=', 'u=rwX,g=rX,o=']);
	});
	it('warns about what is risky, and only then', () => {
		const risky = (mode: number, isFolder = false) => notesOn(mode, isFolder).filter((note) => note.isRisky).length;
		for (const [mode, isFolder] of USUAL) expect(risky(mode, isFolder), numberOf(mode)).toBe(0);
		expect([0o777, 0o666, 0o4755, 0o2755, 0o6777].map((mode) => risky(mode))).toEqual([1, 1, 1, 1, 3]);
		expect([risky(0o777, true), risky(0o1777, true), risky(0o2775, true), risky(0o4644)]).toEqual([1, 0, 0, 0]);
		const texts = (mode: number, isFolder = false) => notesOn(mode, isFolder).map((note) => note.text).join();
		expect(texts(0o077)).toContain('Only the first row');
		expect(texts(0o755, true)).toBe('');
		expect(texts(0o744, true)).toContain('only shows the names');
		expect(texts(0o711, true)).toContain('whoever knows a file’s name');
		expect(texts(0)).toContain('Nobody');
		// Without the right to run, nobody can add anything to a folder.
		expect(texts(0o666, true)).not.toContain('add, rename and delete');
	});
});
