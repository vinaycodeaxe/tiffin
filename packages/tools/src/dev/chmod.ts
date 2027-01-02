/** Who may use a file on Linux and macOS: as a number (755), as letters (rwxr-xr-x), and as a chmod command. */
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';

export const SETUID = 0o4000;
export const SETGID = 0o2000;
export const STICKY = 0o1000;
/** What most computers keep from the group and others when a command doesn't say whom it's for. */
const UMASK = 0o022;

// ── Number and letters ─────────────────────────────────────────────────────

/** 755, or 4755 with one of the three special bits. */
export const numberOf = (mode: number) => mode.toString(8).padStart(3, '0');
/** For a command. `lost`: special bits that were there and shouldn't be any more. Linux takes setuid and setgid from a folder only with five digits, macOS with any number. */
export const numberFor = (mode: number, lost = 0) => numberOf(mode).padStart(lost & (SETUID | SETGID) ? 5 : 3, '0');
export function readNumber(text: string): number {
	const digits = /^(?:0o)?([0-7]{1,5})$/i.exec(text.trim())?.[1];
	const mode = parseInt(digits ?? '', 8);
	if (!(mode <= 0o7777)) throw new ToolError(uiLabel('A number has three or four digits from 0 to 7, such as 755.'));
	return mode;
}
/** As `ls -l` shows it, without the first letter. */
export function lettersOf(mode: number): string {
	const rights = [mode >> 6, mode >> 3, mode].map((part) => [part & 4 ? 'r' : '-', part & 2 ? 'w' : '-', part & 1 ? 'x' : '-']);
	for (const [i, [bit, small, capital]] of ([[SETUID, 's', 'S'], [SETGID, 's', 'S'], [STICKY, 't', 'T']] as const).entries())
		if (mode & bit) rights[i]![2] = rights[i]![2] === 'x' ? small : capital;
	return rights.flat().join('');
}
/** Nine letters, or a whole line of `ls -l`, whose first letter says whether it's a folder. */
export function readLetters(text: string): { mode: number; isFolder?: boolean } {
	const [, type, letters] = /^([-dlbcps])?([r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-])[.@+]?(?:\s|$)/.exec(text.trim()) ?? [];
	if (!letters) throw new ToolError(uiLabel('There are nine letters or dashes, such as rwxr-xr-x.'));
	let mode = 0;
	for (const [i, letter] of [...letters].entries()) {
		if (/[rwxst]/.test(letter)) mode |= 0o400 >> i;
		if (/[sStT]/.test(letter)) mode |= SETUID >> ((i - 2) / 3);
	}
	return { mode, ...(type && { isFolder: type === 'd' }) };
}

// ── Commands ───────────────────────────────────────────────────────────────

/** Each with its special bit: setuid belongs to the owner, setgid to the group, sticky to others. */
const WHO: Record<string, number> = { u: 0o4700, g: 0o2070, o: 0o1007, a: 0o7777 };
const LETTER: Record<string, number> = { r: 0o444, w: 0o222, x: 0o111, s: 0o6000, t: 0o1000 };

/** What `u+x,go-w` makes of a mode, as on Linux. */
function change(text: string, before: number, isFolder: boolean): number {
	let mode = before;
	for (const part of text.split(',')) {
		const [, who, steps] = /^([ugoa]*)((?:[-+=](?:[ugo]|[rwxXst]*))+)$/.exec(part) ?? [];
		if (who === undefined) throw new ToolError(uiLabel('This isn’t a chmod command that can be read. Example: chmod u+x,go-w script.sh'));
		const whom = [...who].reduce((bits, letter) => bits | WHO[letter]!, 0);
		for (const [, sign, what = ''] of steps!.matchAll(/([-+=])([ugo]|[rwxXst]*)/g)) {
			const copied = 'ogu'.indexOf(what);
			let bits = what && copied >= 0 ? ((mode >> (copied * 3)) & 7) * 0o111 : [...what].reduce((sum, letter) => sum | (LETTER[letter] ?? 0), 0);
			if (what.includes('X') && (isFolder || mode & 0o111)) bits |= 0o111;
			// A folder keeps these two unless they're named.
			const kept = isFolder && !what.includes('s') ? SETUID | SETGID : 0;
			bits &= whom || ~UMASK;
			if (sign === '+') mode |= bits;
			else if (sign === '-') mode &= ~bits;
			else mode = (mode & (~(whom || 0o7777) | kept)) | bits;
		}
	}
	return mode;
}

export interface Command {
	mode: number;
	/** The mode as it was written, such as `u+x`. */
	written: string;
	/** What stands before the mode, such as `sudo chmod -R`, and after it. */
	start: string;
	names: string;
	/** In letters, so what it does depends on what was there before. */
	isChange: boolean;
}
/** Reads a command. Letters such as `u+x` change what was there before. */
export function readCommand(text: string, before: number, isFolder: boolean): Command {
	const [, start = 'chmod', mode, names] = /^\s*(?:[$#]\s+)?(?:((?:sudo\s+)?chmod(?:\s+-(?:-(?=\s)|(?![-rwxXstugoa,+=]*(?:\s|$))\S+))*)\s+)?(\S+)\s*(.*?)\s*$/s.exec(text) ?? [];
	if (!mode) throw new ToolError(uiLabel('This isn’t a chmod command that can be read. Example: chmod u+x,go-w script.sh'));
	const isChange = !/^\d/.test(mode);
	// As on Linux, where a folder keeps these two with fewer than five digits.
	const kept = isFolder && mode.length < 5 ? before & (SETUID | SETGID) : 0;
	return { mode: isChange ? change(mode, before, isFolder) : readNumber(mode) | kept, written: mode, start: start.replace(/\s+/g, ' '), names: names!, isChange };
}
/** `u=rwx,go=rx`. With a capital X, only folders and programs get the right to run. `lost` special bits have to be named: Linux keeps the first two for a folder, and macOS the last one after `o=`. */
export function wordsOf(mode: number, x = 'x', lost = 0): string {
	const parts = [mode >> 6, mode >> 3, mode].map((part, i) => `${part & 4 ? 'r' : ''}${part & 2 ? 'w' : ''}${part & 1 ? x : ''}${i < 2 && mode & (SETUID >> i) ? 's' : ''}`);
	const groups = new Map<string, string>();
	for (const [i, rights] of parts.entries()) groups.set(rights, (groups.get(rights) ?? '') + 'ugo'[i]!);
	const whose = `${lost & SETUID ? 'u' : ''}${lost & SETGID ? 'g' : ''}`;
	return [...[...groups].map(([rights, who]) => `${who.length === 3 ? 'a' : who}=${rights}`), mode & STICKY ? '+t' : lost & STICKY ? '-t' : '', whose && `${whose}-s`].filter(Boolean).join(',');
}

// ── What to know about it ──────────────────────────────────────────────────

export interface Note {
	isRisky: boolean;
	text: UiMessage;
}
export function notesOn(mode: number, isFolder: boolean): Note[] {
	const notes: Note[] = [];
	const add = (isRisky: boolean, text: UiMessage) => notes.push({ isRisky, text });
	const [owner, group, others] = [mode >> 6, mode >> 3, mode].map((part) => part & 7) as [number, number, number];
	const everyPart = [owner, group, others];
	if (others & 2 && !isFolder) add(true, uiLabel('Everybody on this computer can change it, and so can a website’s program that somebody took over. Give this right to a group instead.'));
	else if ((others & 3) === 3 && mode & STICKY) add(false, uiLabel('Everybody can put files into it, but only delete their own. The folder /tmp works like this.'));
	else if (isFolder && (others & 3) === 3) add(true, uiLabel('Everybody on this computer can add, rename and delete files in it, and so can a website’s program that somebody took over. Give this right to a group instead.'));
	if (!isFolder && mode & 0o111) {
		if (mode & SETUID) add(true, uiLabel('Whoever runs it has the rights of its owner. If that’s root, a mistake in the program can open the whole computer. Only some system programs need this.'));
		if (mode & SETGID) add(true, uiLabel('Whoever runs it has the rights of its group. Only some system programs need this.'));
	}
	if (!isFolder && others & 4) add(false, uiLabel('Everybody on this computer can read it. For keys, passwords and backups, use 600. SSH doesn’t even accept a private key that others can read.'));
	if ((group | others) & ~owner || others & ~group) add(false, uiLabel('Only the first row that fits somebody counts: the owner doesn’t get what only the group or others have.'));
	if (isFolder && everyPart.some((part) => part & 6 && !(part & 1))) add(false, uiLabel('In a folder, Read only shows the names. Opening, adding and deleting files takes Run, too.'));
	if (isFolder && everyPart.some((part) => (part & 5) === 1)) add(false, uiLabel('Run without Read: whoever knows a file’s name can open it, but there’s no list of names.'));
	if (!(mode & 0o777)) add(false, uiLabel('Nobody can use it, apart from the administrator (root).'));
	return notes;
}

/** What's often used, and what for. */
export const USUAL: [mode: number, isFolder: boolean, text: UiMessage][] = [
	[0o644, false, uiLabel('Ordinary files')],
	[0o755, false, uiLabel('Programs and scripts that everyone can run')],
	[0o755, true, uiLabel('Ordinary folders')],
	[0o600, false, uiLabel('Private files, such as SSH keys')],
	[0o700, true, uiLabel('Private folders, such as .ssh')],
	[0o640, false, uiLabel('Settings with a password, for you and one group')],
	[0o2775, true, uiLabel('Folders in which a group works together')],
	[0o1777, true, uiLabel('Folders for everyone, such as /tmp')]
];
