import { formatBytes, formatDuration } from '@tiffin/core';
import type { Overview } from '@tiffin/tools/security/pcap/overview';
import { language, tr } from '#lib/i18n/messages.svelte.js';
import { placeText, tell } from './findings.js';
import { moment } from './time.js';
import { endOf } from './told.js';

/** The overview as text, for a ticket or an email. */
export function summary(name: string, overview: Overview): string {
	const list = (title: string, lines: string[]) =>
		lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [];
	return [
		name,
		`${moment(overview.start)} – ${moment(overview.start + overview.length)} (${formatDuration(overview.length)})`,
		tr('Data packets: {count}', { count: overview.packets.toLocaleString(language.intl) }) +
			`, ${formatBytes(overview.bytes)}`,
		...list(tr('Worth a look'), [
			...overview.findings.map((one) => {
				const { title, evidence } = tell(one);
				return [tr(title), ...evidence.filter(Boolean)].join(' – ');
			}),
			...(overview.unseen ? [tr(endOf(true))] : [])
		]),
		...list(
			tr('Who talked with whom'),
			overview.pairs
				.slice(0, 10)
				.map(
					({ a, b, bytes, protocols }) =>
						`${placeText(a)} ↔ ${placeText(b)}: ${formatBytes(bytes)} (${protocols.join(', ')})`
				)
		),
		...list(
			tr('Devices in this network'),
			overview.devices
				.slice(0, 30)
				.map(({ names, addresses, mac, router }) =>
					[names.join(', '), addresses.join(', '), mac, router ? tr('Router') : '']
						.filter(Boolean)
						.join(' · ')
				)
		)
	].join('\n');
}
