import { phrase, uiLabel } from '@tiffin/core';
import type { Finding, Place } from '@tiffin/tools/security/pcap/overview';
import { isoTime } from '@tiffin/tools/security/when';
import { language } from '#lib/i18n/messages.svelte.js';
import type { Told } from './told.js';

export const placeText = ({ name, address }: Place): string =>
	name ? `${name} (${address})` : address;

/** Dates in evidence look the same in every language. */
const iso = (ms: number) => isoTime(ms).slice(0, 10) || '–';

export function tell(finding: Finding): Told {
	switch (finding.kind) {
		case 'signIns':
			return {
				title: phrase('Passwords sent without encryption: {count}', {
					count: finding.count.toLocaleString(language.intl)
				}),
				hint: uiLabel(
					'Anybody on the way could read them. Change these passwords, and use the encrypted form of the service, such as HTTPS, SFTP or IMAPS.'
				),
				evidence: finding.list.map(
					({ how, user, server, name }) =>
						`${how} · ${user || '–'} · •••••• → ${placeText({ name, address: server })}`
				)
			};
		case 'claims':
			return {
				title: phrase('More than one device says it’s {address}', { address: finding.address }),
				hint: uiLabel(
					'An address may have been given out twice, or two devices stand in for each other. It’s also how somebody redirects other people’s traffic. Check which of them is the right one.'
				),
				evidence: finding.macs.map(({ mac, times }) => `${mac} × ${times}`)
			};
		case 'scan':
		case 'sweep':
		case 'search':
			return {
				title:
					finding.kind === 'scan'
						? phrase('{who} tried {count} ports of {target}', {
								who: placeText(finding.who),
								count: finding.ports.toLocaleString(language.intl),
								target: placeText(finding.target)
							})
						: finding.kind === 'sweep'
							? phrase('{who} tried port {port} on {count} devices', {
									who: placeText(finding.who),
									port: finding.port,
									count: finding.targets.toLocaleString(language.intl)
								})
							: phrase('{who} searched the network for {count} addresses', {
									who: finding.who,
									count: finding.targets.toLocaleString(language.intl)
								}),
				hint: uiLabel(
					'Inventories and security checks do this, and so does somebody looking for a way in. Find out who uses this device.'
				),
				evidence:
					finding.kind === 'scan' && finding.open.length
						? [`${finding.udp ? 'UDP' : 'TCP'} ✓ ${finding.open.join(', ')}`]
						: []
			};
		case 'program':
			return {
				title: phrase('Programs loaded without encryption: {count}', {
					count: finding.count.toLocaleString(language.intl)
				}),
				hint: uiLabel(
					'Somebody on the way could have exchanged them. Check where they’re from before anybody runs them.'
				),
				evidence: finding.files.map(({ name, host }) => `${name} ← ${host}`)
			};
		case 'outdated':
			return {
				title: phrase('{version} is still in use', { version: finding.what }),
				hint: uiLabel(
					'It has known weaknesses. Update what still needs it, and turn it off on the server.'
				),
				evidence: [finding.servers.join(', ')]
			};
		case 'certificate':
			return {
				title: phrase('The certificate of {server} isn’t valid', { server: finding.server }),
				hint: uiLabel(
					'Browsers warn about this, and people get used to clicking the warning away. Renew the certificate.'
				),
				evidence: [`${finding.name} · ${iso(finding.from)} – ${iso(finding.to)}`]
			};
		case 'dhcp':
			return {
				title: uiLabel('More than one server hands out addresses (DHCP)'),
				hint: uiLabel(
					'If only one of them is yours, the other can send devices the wrong way. Often it’s a second router that somebody plugged in.'
				),
				evidence: [finding.servers.join(', ')]
			};
		case 'thrownOut':
			return {
				title: phrase('Devices were told to leave the Wi-Fi {count} times', {
					count: finding.times
				}),
				hint: uiLabel(
					'Access points do that now and then. In large numbers, somebody may be disturbing the network.'
				),
				evidence: [finding.from]
			};
		case 'regular':
			return {
				title: phrase('{who} contacts {server} every {count} seconds', {
					who: placeText(finding.who),
					server: placeText(finding.server),
					count: Math.round(finding.every)
				}),
				hint: uiLabel(
					'Programs that look for news do this. So does malware that waits for orders, so make sure you know which program it is.'
				),
				evidence: [`TCP ${finding.port} × ${finding.times}`]
			};
		case 'longNames':
			return {
				title: phrase('Unusually long names under {domain}: {count}', {
					domain: finding.domain,
					count: finding.names
				}),
				hint: uiLabel(
					'Data can be smuggled out in such names. Some antivirus programs and content networks use them too.'
				),
				evidence: [finding.who.join(', ')]
			};
		case 'noName':
			return {
				title: phrase('Names that don’t exist: {count}', {
					count: finding.count.toLocaleString(language.intl)
				}),
				hint: uiLabel(
					'Mostly that’s a typing mistake or an old setting. Many names that look random can come from malware.'
				),
				evidence: [finding.names.join(', ')]
			};
		case 'refused':
			return {
				title: phrase('Refused connections: {count}', {
					count: finding.count.toLocaleString(language.intl)
				}),
				hint: uiLabel(
					'The server or a firewall says no. Check whether the service runs there, and on this port.'
				),
				evidence: [finding.servers.join(', ')]
			};
		case 'unanswered':
			return {
				title: phrase('Connections without an answer: {count}', {
					count: finding.count.toLocaleString(language.intl)
				}),
				hint: uiLabel('Nobody is there, or a firewall drops the packets without a word.'),
				evidence: [finding.servers.join(', ')]
			};
		case 'again':
			return {
				title: phrase('{percent} % of TCP packets were sent again', {
					percent: finding.percent.toLocaleString(language.intl)
				}),
				hint: uiLabel(
					'That slows everything down. Look for weak Wi-Fi, a bad cable or an overloaded line. A recording that has every packet twice looks the same.'
				),
				evidence: []
			};
	}
}
