/** Tools for people who look after a network or a server. They only read files that somebody already has. */
import { defineTool } from '../lib/util';

export const pcap = defineTool({
	id: 'security.pcap',
	version: 1,
	title: 'PCAP viewer',
	summary: 'Open a network recording and see who talked with whom, and what’s worth a look.',
	category: 'security',
	keywords: ['pcap', 'pcapng', 'cap file', 'wireshark', 'tcpdump', 'packet capture', 'pcap analyzer', 'pcap file viewer', 'network traffic', 'sniffer', 'ja4', 'tcp stream'],
	icon: 'network',
	kind: 'studio',
	accepts: ['application/vnd.tcpdump.pcap'],
	produces: ['application/vnd.tcpdump.pcap', 'text/csv'],
	batch: 'none',
	env: 'main',
	ui: 'pcap',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'PCAP viewer — open .pcap and .pcapng files online',
		answer: 'Open a network recording from Wireshark or tcpdump in your browser. See who talked with whom, which names and pages were asked for, and what’s worth a look, such as readable passwords or tried ports. Recordings can be full of secrets, so nothing is uploaded.',
		steps: ['Choose a .pcap or .pcapng file, also packed as .gz, or try the sample.', 'Start with the overview, and open the conversations and packets behind it.', 'Filter the packets, and save them as a table, as a smaller recording or as a copy to share.'],
		limits: [
			'It reads recordings and doesn’t make them. Record with Wireshark or tcpdump, and only where you’re allowed to.',
			'Encrypted content stays secret. Of TLS and QUIC you see names, versions and fingerprints.',
			'It explains the most common protocols and names many others. For rare ones, and for decrypting with keys, use Wireshark.',
			'A finding is a hint and not proof. A recording without findings can still have an attack in it.'
		],
		faq: [
			{ q: 'Can other people see my recording?', a: 'No. Some websites publish every recording that’s analysed there for free. Here, nobody else ever gets it.' },
			{ q: 'How large can the file be?', a: 'Several gigabytes on a computer, because only an index stays in memory. Phones can open smaller ones.' },
			{ q: 'Do Wireshark’s filters work?', a: 'The common ones do: ip.addr == 10.0.0.5, tcp.port == 443, dns or http.request.method == "POST", joined with and, or, not and brackets. You can also open a packet and choose a value to filter by.' },
			{ q: 'How can I share a recording safely?', a: 'Save a copy to share. It has only headers, and each address is replaced by another one, always the same. Names, pages and passwords are gone. Ports, sizes and times stay, and for many faults that’s enough.' }
		]
	}
});

export const evtx = defineTool({
	id: 'security.evtx',
	version: 1,
	title: 'EVTX viewer',
	summary: 'Open Windows event logs on any computer. See sign-ins, new accounts and what else is worth a look.',
	category: 'security',
	keywords: ['evtx', 'windows event log', 'event viewer', 'event log viewer', 'evtx to excel', 'evtx to csv', 'evtx to json', 'evtx parser', 'security.evtx', 'event id', '4625', '4624', '7045', 'sysmon', 'failed logon'],
	icon: 'logs',
	kind: 'studio',
	accepts: ['application/x-ms-evtx'],
	produces: ['text/csv', 'application/json', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
	batch: 'none',
	env: 'main',
	ui: 'evtx',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'EVTX viewer online — Windows event logs to Excel or CSV',
		answer: 'Open .evtx files from Windows in your browser, also on a Mac, Linux computer or phone. See failed sign-ins, new accounts, services and cleared logs first, filter all events, and save them for Excel, as CSV or as JSON. The logs are read on your device.',
		steps: ['Choose one or more .evtx files, or try the sample. Several files become one timeline.', 'Start with the overview, and open the events behind it.', 'Filter by words, event ID, level, source or time, and save what’s left as a table.'],
		limits: [
			'Event logs have values, but not the sentences that Windows shows with them. About 200 important events are explained here in our own words. For the others you see all values.',
			'It reads logs that were saved or copied. It can’t read those of a running computer or over the network.',
			'Logs of Windows XP and 2003 (.evt) have to be saved as .evtx first, with the Event Viewer of Windows.',
			'A finding is a hint and not proof. What Windows wasn’t told to write down isn’t in the log.'
		],
		faq: [
			{ q: 'Where are the log files?', a: 'In C:\\Windows\\System32\\winevt\\Logs. Security.evtx has the sign-ins, and System.evtx has services and restarts. Windows keeps them open, so copy them as an administrator, or choose “Save All Events As” in the Event Viewer.' },
			{ q: 'How do I get event logs into Excel?', a: 'Filter by the event ID you need, such as 4625, and choose “Save for Excel”. Times are real dates, and each value has a column of its own.' },
			{ q: 'How large can the files be?', a: 'Hundreds of megabytes are no problem on a computer, because only an index stays in memory. Damaged places are skipped, and the rest is shown.' }
		]
	}
});
