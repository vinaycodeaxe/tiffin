import { uiLabel, formatDuration } from '@tiffin/core';
import type { ChangeKind } from '@tiffin/tools/security/nmap/compare';
import type { ScanOverview } from '@tiffin/tools/security/nmap/open';
import type { ReportWords } from '@tiffin/tools/security/nmap/report';
import { UNSEEN } from '@tiffin/tools/security/unseen';
import { language, tr } from '#lib/i18n/messages.svelte.js';
import { direction, plain } from '#lib/i18n/languages.js';
import { tellScan } from './scan-findings.js';
import { moment } from './time.js';

export const KINDS: Record<ChangeKind, string> = {
	'host-new': uiLabel('New host'),
	'host-gone': uiLabel('Host gone'),
	'port-new': uiLabel('Port opened'),
	'port-gone': uiLabel('Port closed'),
	changed: uiLabel('Service changed'),
	device: uiLabel('Another device')
};

/** What's known about a scan as a whole. */
export function factsOf(scan: ScanOverview): [name: string, value: string][] {
	const program = `${scan.program === 'nmap' ? 'Nmap' : scan.program} ${scan.version}`.trim();
	const facts: [string, string][] = [
		[tr('Made with'), program],
		[tr('Date and time'), scan.start ? moment(scan.start) : ''],
		[
			tr('Duration'),
			scan.start && scan.end > scan.start ? formatDuration(scan.end - scan.start) : ''
		],
		[
			tr('Hosts'),
			scan.total > scan.up
				? `${scan.up.toLocaleString(language.intl)} / ${scan.total.toLocaleString(language.intl)}`
				: scan.up.toLocaleString(language.intl)
		],
		[tr('Open ports'), scan.open.toLocaleString(language.intl)],
		[tr('Command that was run'), scan.command]
	];
	return facts.filter(([, value]) => value);
}

/** Everything that a report says around the scan. */
export function reportWords(scan: ScanOverview, title: string): ReportWords {
	const words: ReportWords = {
		lang: language.current,
		rtl: direction(language.current) === 'rtl',
		title,
		facts: factsOf(scan),
		findings: scan.findings.map((one) => {
			const { title: name, hint, evidence } = tellScan(one);
			return { title: tr(name), hint: tr(hint), evidence };
		}),
		worthALook: tr('Worth a look'),
		hosts: tr('Hosts'),
		address: tr('IP address'),
		name: tr('Host name'),
		system: tr('Operating system'),
		port: tr('Port number'),
		state: tr('Port state'),
		service: tr('Network service'),
		version: tr('Software and version'),
		changes: tr('Changes'),
		change: tr('Kind of change'),
		before: tr('Earlier scan'),
		after: tr('Later scan'),
		openPorts: tr('Open ports'),
		kinds: Object.fromEntries(
			Object.entries(KINDS).map(([kind, text]) => [kind, tr(text)])
		) as ReportWords['kinds'],
		nothing: tr('No open ports were found.'),
		note: [
			scan.unseen ? tr(UNSEEN) : '',
			tr('A scan shows what answered at that time. It doesn’t prove that nothing else is there.')
		]
			.filter(Boolean)
			.join(' ')
	};
	// Without the marks that keep numbers in order on the page. Nobody expects those in a file.
	return JSON.parse(plain(JSON.stringify(words))) as ReportWords;
}
