import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import type { Wanted } from '@tiffin/tools/security/evtx/find';
import type { ActRow, Finding } from '@tiffin/tools/security/evtx/overview';
import type { Guessed } from '@tiffin/tools/security/tries';
import { isoTime } from '@tiffin/tools/security/when';
import { language, tr } from '#lib/i18n/messages.svelte.js';
import type { Told } from './told.js';

/** The same in every language, like everything else that's evidence. */
const stamp = (ms: number) =>
	isoTime(ms).slice(0, 19).replace('T', ' ').replace(/.$/, '$& UTC') || '–';
const act = ({ what, detail, by, time }: ActRow) =>
	[detail ? `${what} → ${detail}` : what, by && tr('by {user}', { user: by }), stamp(time)]
		.filter(Boolean)
		.join(' · ');

const TITLES: Record<string, [title: string, hint: UiMessage]> = {
	cleared: [
		uiLabel('Logs cleared: {count}'),
		uiLabel('Normal work hardly ever needs that. Find out who did it and why.')
	],
	malware: [
		uiLabel('Malware found by Microsoft Defender: {count}'),
		uiLabel('Check whether it was removed, and where it came from.')
	],
	off: [
		uiLabel('Protection turned off or changed: {count}'),
		uiLabel(
			'Updates and other antivirus programs do that too. If it was neither of them, turn it on again and find out who did it.'
		)
	],
	groups: [
		uiLabel('Accounts added to a group with more rights: {count}'),
		uiLabel('They can now do much more. Make sure that each of them is meant to.')
	],
	accounts: [
		uiLabel('New accounts: {count}'),
		uiLabel('Make sure that somebody you know made them.')
	],
	services: [
		uiLabel('New services: {count}'),
		uiLabel(
			'Drivers and installers add services, and so does malware that wants to stay. Check the programs behind them.'
		)
	],
	tasks: [
		uiLabel('New scheduled tasks: {count}'),
		uiLabel('They start programs by themselves. Check the ones you don’t know.')
	]
};

/** Somebody signed in after many failures, in any kind of log. */
export function guessedStory(list: Guessed[], when: (ms: number) => string): Told {
	const { user, from, failures } = list[0]!;
	return {
		title: from
			? phrase('{user} signed in from {from} after {count} failed sign-ins', {
					user,
					from,
					count: failures
				})
			: phrase('{user} signed in after {count} failed sign-ins', { user, count: failures }),
		hint: uiLabel(
			'Ask whether that was the right person. If not, somebody found out the password: change it, and look at what the account did afterwards.'
		),
		evidence: list.map(
			(one) => `${one.user} ← ${one.from || '–'} · ${one.failures} × · ${when(one.time)}`
		)
	};
}

export function tellLog(finding: Finding): Told {
	const count = finding.count.toLocaleString(language.intl);
	switch (finding.kind) {
		case 'guessed':
			return guessedStory(finding.list, stamp);
		case 'spread': {
			const { from, users } = finding.list[0]!;
			return {
				title: phrase('{from} tried to sign in to {count} accounts', { from, count: users }),
				hint: uiLabel(
					'Somebody who guesses passwords does that. So does a program with an old list of accounts.'
				),
				evidence: finding.list.map((one) => `${one.from} · ${one.users} · ${one.failures} ×`)
			};
		}
		case 'locked':
			return {
				title: phrase('Accounts locked: {count}', { count }),
				hint: uiLabel('Somebody guessed passwords, or a device still uses an old one.'),
				evidence: [finding.list.join(', ')]
			};
		case 'failures':
			return {
				title: phrase('Failed sign-ins: {count}', { count }),
				hint: uiLabel(
					'Computers on the internet try passwords all day. Allow sign-ins only from where they’re needed, and use long passwords.'
				),
				evidence: finding.list.map(
					({ user, from, failed }) => `${user} ← ${from || '–'} · ${failed} ×`
				)
			};
		default: {
			const [title, hint] = TITLES[finding.kind]!;
			return { title: phrase(title, { count }), hint, evidence: finding.list.map(act) };
		}
	}
}

/** The events behind a finding. */
export function behind(finding: Finding): Partial<Wanted> {
	switch (finding.kind) {
		case 'guessed': {
			const { user, from } = finding.list[0]!;
			return from ? { text: `"${user}" ${from}` } : { user };
		}
		case 'spread':
			return { ids: '4625, 4768, 4771, 4776', text: finding.list[0]!.from, level: 'failure' };
		case 'locked':
			return { ids: '4740' };
		case 'failures':
			return { ids: '4625, 4768, 4771, 4776', level: 'failure' };
		default:
			return { ids: finding.ids, source: finding.source };
	}
}
