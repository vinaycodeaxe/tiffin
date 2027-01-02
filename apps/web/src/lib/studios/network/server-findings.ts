import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { AIMS } from '@tiffin/tools/security/serverlog/attempts';
import type { Finding, Overview, Wanted } from '@tiffin/tools/security/serverlog/open';
import { isoTime } from '@tiffin/tools/security/when';
import { language, tr } from '#lib/i18n/messages.svelte.js';
import { guessedStory } from './log-findings.js';
import type { Told } from './told.js';

/** The server's own clock, as it's in the lines. */
export const stamp = (ms: number): string => isoTime(ms).slice(0, 19).replace('T', ' ') || '–';
/** From when to when. One day is named only once. */
export const span = (start: number, end: number): string => {
	const [from, to] = [stamp(start), stamp(end)];
	return `${from} – ${from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to}`;
};
const short = (text: string, most = 160) => (text.length > most ? `${text.slice(0, most)}…` : text);

const ABOUT: Record<'answered' | 'same', [title: string, hint: UiMessage]> = {
	answered: [
		uiLabel('Attempts answered with success: {count}'),
		uiLabel(
			'The server sent something to somebody who looked for weak spots. Open these addresses yourself. If one shows what isn’t meant for everybody, take it away and change the passwords in it.'
		)
	],
	same: [
		uiLabel('The same answer for everything: {count}'),
		uiLabel(
			'These attempts got a page of exactly the same size, so it’s probably your start page and nothing was found. Let the server answer 404 for what doesn’t exist, and real finds will stand out.'
		)
	]
};

/** How many lines weren't understood, or false when all were. */
export const puzzling = (files: Overview['files']): UiMessage | false => {
	const count = files.reduce((sum, { strange }) => sum + strange, 0);
	return (
		count > 0 &&
		phrase('Lines that weren’t understood: {count}', {
			count: count.toLocaleString(language.intl)
		})
	);
};

export function tellServer(finding: Finding): Told {
	const count = finding.count.toLocaleString(language.intl);
	switch (finding.kind) {
		case 'answered':
		case 'same': {
			const [title, hint] = ABOUT[finding.kind];
			return {
				title: phrase(title, { count }),
				hint,
				evidence: finding.list.map(({ from, method, path, status, size, time }) =>
					[
						`${method} ${short(path)} → ${status}`,
						size < 0 ? '' : `${size.toLocaleString(language.intl)} B`,
						from,
						stamp(time)
					]
						.filter(Boolean)
						.join(' · ')
				)
			};
		}
		case 'guessed':
			return guessedStory(finding.list, stamp);
		case 'posts': {
			const { from, posts, page } = finding.list[0]!;
			return {
				title: phrase('{from} sent {count} sign-ins to {page}', { from, count: posts, page }),
				hint: uiLabel(
					'That’s what guessing passwords looks like. An app that signs in each time or an office with many people can look the same, so see who it is. Limit how often one address may try, and use a second factor.'
				),
				evidence: finding.list.map((one) => `${one.from} · ${one.posts} × ${short(one.page)}`)
			};
		}
		case 'root':
			return {
				title: uiLabel('Somebody signed in as root with a password'),
				hint: uiLabel(
					'Every attacker tries this name. Sign in under another one with a key, and turn off passwords and root in sshd_config.'
				),
				evidence: finding.list.map(
					({ from, times, time }) => `${from} · ${times} × · ${stamp(time)}`
				)
			};
		case 'broken':
			return {
				title: phrase('Server errors: {count}', { count }),
				hint: uiLabel(
					'Something on the server broke. Its error log says why, at the same time as these lines.'
				),
				evidence: finding.list.map((one) => `${one.status} ${short(one.path)} · ${one.count} ×`)
			};
		case 'attempts':
			return {
				title: phrase('Attempts to get in: {count}', { count }),
				hint: uiLabel(
					'That’s everyday life on the internet: programs try every server. What counts is whether one of them was answered with success.'
				),
				evidence: finding.aims.map(
					([aim, n]) => `${tr(AIMS[aim])} · ${n.toLocaleString(language.intl)}`
				)
			};
		case 'failures':
			return {
				title: phrase('Failed sign-ins: {count}', { count }),
				hint: uiLabel(
					'Computers on the internet try passwords all day. Allow sign-ins only from where they’re needed, and use long passwords.'
				),
				evidence: finding.list.map(
					({ from, failed, names }) => `${from} · ${failed} × · ${names.join(', ')}`
				)
			};
		case 'scanners':
			return {
				title: uiLabel('Programs that look for weak spots'),
				hint: uiLabel(
					'They say openly who they are. Many belong to projects that count what’s on the internet.'
				),
				evidence: finding.list
			};
	}
}

/** The lines behind a finding. */
export function linesBehind(finding: Finding): [text: string, only: Wanted['only']] {
	switch (finding.kind) {
		case 'answered':
		case 'same':
			return ['', 'answered'];
		case 'guessed':
			return [finding.list[0]!.from, ''];
		case 'posts':
			return [`${finding.list[0]!.from} "post ${finding.list[0]!.page}"`, ''];
		case 'root':
			return ['"for root from"', 'worked'];
		case 'broken':
			return ['', 'broken'];
		case 'attempts':
			return ['', 'attempts'];
		case 'failures':
			return ['', 'failed'];
		case 'scanners':
			return [`"${finding.list[0]!.replace(/ × [\d.,]+$/, '')}"`, ''];
	}
}
