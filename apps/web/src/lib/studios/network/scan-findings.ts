import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import type { Finding } from '@tiffin/tools/security/nmap/findings';
import { language } from '#lib/i18n/messages.svelte.js';
import type { Told } from './told.js';

const ABOUT: Record<Finding['kind'], [title: string, hint: UiMessage]> = {
	weak: [
		uiLabel('Known weaknesses: {count}'),
		uiLabel(
			'A script of Nmap says so. Update these systems, or take them off the network until you can. Then scan again.'
		)
	],
	open: [
		uiLabel('Open without a password: {count}'),
		uiLabel(
			'Anybody who reaches these services can use them, or read what they say about themselves. Set a password, or allow only those who need them.'
		)
	],
	readable: [
		uiLabel('Services without encryption: {count}'),
		uiLabel(
			'Passwords and content can be read on the way. Use the encrypted form, such as SSH or SFTP, and turn these off.'
		)
	],
	inside: [
		uiLabel('Databases and remote control that can be reached: {count}'),
		uiLabel(
			'Only few computers need them. Let the firewall allow just those, and never the internet.'
		)
	],
	certificate: [
		uiLabel('Certificates that have expired or soon will: {count}'),
		uiLabel('Renew them, so that nobody gets used to clicking a warning away.')
	],
	tls: [
		uiLabel('Old versions of SSL and TLS: {count}'),
		uiLabel('They have known weaknesses. Turn off everything before TLS 1.2 on the server.')
	],
	smb: [
		uiLabel('Weak settings of Windows file sharing: {count}'),
		uiLabel('Turn off SMBv1, and let servers and computers require signed messages.')
	]
};

export function tellScan(finding: Finding): Told {
	const [title, hint] = ABOUT[finding.kind];
	return {
		title: phrase(title, { count: finding.count.toLocaleString(language.intl) }),
		hint,
		evidence: finding.list
			.slice(0, 12)
			.map(({ host, port, what }) => [`${host}${port && `:${port}`}`, what].join(' · '))
			.concat(finding.list.length > 12 ? ['…'] : [])
	};
}
