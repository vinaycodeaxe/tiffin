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

export const serverLog = defineTool({
	id: 'security.server-log',
	version: 1,
	title: 'Server log analyser',
	summary: 'See who tried to get into your server, and whether it gave something away. For web server and SSH logs.',
	category: 'security',
	keywords: ['log analyzer', 'log analyser', 'server log', 'access log', 'access.log', 'nginx log', 'apache log', 'iis log', 'auth.log', 'ssh log', 'journalctl', 'secure log', 'goaccess', 'log viewer', 'failed ssh logins', 'brute force', 'block ip list', 'web server statistics'],
	icon: 'server',
	kind: 'studio',
	accepts: ['text/plain', 'application/gzip', 'application/json'],
	produces: ['text/csv', 'text/plain'],
	batch: 'none',
	env: 'main',
	ui: 'server-log',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Server log analyser — access.log and SSH logs online',
		answer: 'Open the logs of a web server or of SSH in your browser. See requests, errors and bots, who tried to get in, and above all whether the server answered an attempt with success. It works for Apache, Nginx, IIS, JSON logs, auth.log and journalctl. Nothing is uploaded.',
		steps: ['Choose one or more logs, also packed as .gz, or try the sample.', 'Start with what’s worth a look, and open the lines behind it.', 'Save tables as CSV, or a list of addresses to block for Nginx or ufw.'],
		limits: [
			'It finds attempts by what’s in the address. What was sent in a form, and attacks without a trace in the log, can’t be seen.',
			'An answer with success isn’t always a break-in. Open the address yourself, and decide.',
			'Error logs and logs with a format of your own aren’t read. Lines that weren’t understood are counted and shown.',
			'Addresses aren’t looked up, because that would send them to somebody else. So there are no countries.'
		],
		faq: [
			{ q: 'Which logs does it read?', a: 'Access logs of Apache and Nginx (common and combined), IIS and others in the W3C format, JSON lines as from Caddy, Traefik or Nginx, and sign-ins with SSH from auth.log, secure or journalctl. It finds the format by itself, and several files are counted together.' },
			{ q: 'How large can a log be?', a: 'Gigabytes, because it’s read piece by piece and only the counts stay in memory. A log of 1 GB takes some seconds on a computer.' },
			{ q: 'Should I block every address that tried something?', a: 'Hardly. There are new ones every day, and most give up by themselves. Keep your programs up to date, use keys for SSH, and limit how often one address may try. A list helps when a few of them make most of the trouble.' }
		]
	}
});

export const nmap = defineTool({
	id: 'security.nmap',
	version: 1,
	title: 'Nmap XML viewer',
	summary: 'Open a scan by Nmap: hosts, ports and services, what has changed since the last one, and a report.',
	category: 'security',
	keywords: ['nmap', 'nmap xml', 'nmap xml to csv', 'nmap xml to html', 'nmap xml to excel', 'nmap report', 'nmap viewer', 'nmap results', 'ndiff', 'compare nmap scans', 'masscan', 'port scan report', 'open ports', 'zenmap'],
	icon: 'radar',
	kind: 'studio',
	accepts: ['application/xml', 'text/xml', 'application/gzip'],
	produces: ['text/csv', 'text/markdown', 'text/html', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
	batch: 'none',
	env: 'main',
	ui: 'nmap',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Nmap XML viewer — scans to CSV, Excel, HTML or Markdown',
		answer: 'Open the XML file of an Nmap scan in your browser. See hosts, ports and services, filter them, compare two scans, and save a report to print or a table for Excel. It only reads scans and never makes one, and nothing is uploaded.',
		steps: ['Scan your own network with nmap -oX scan.xml, and choose that file. Or try the sample.', 'Look at what’s worth a look, by host or by service. Add an older scan to see what has changed.', 'Save the report as a page or Markdown, or all ports as a table.'],
		limits: [
			'It doesn’t scan. Scan only networks that are yours, or where somebody in charge has allowed it in writing.',
			'It knows only what Nmap asked. Without -sV and -sC, a scan has no versions and no scripts.',
			'It doesn’t look up weaknesses for a version. It only shows what the scripts of Nmap found.',
			'A scan shows what answered at that time. A firewall in between can hide the rest.'
		],
		faq: [
			{ q: 'How do I get the XML file?', a: 'Add -oX scan.xml to your command, such as nmap -sV -sC -oX scan.xml 192.168.1.0/24. With -oA scan you get all forms at once. Files of masscan (-oX) work too, and so do scans that were stopped early.' },
			{ q: 'How are two scans compared?', a: 'Hosts are recognised by their address, or by MAC address or name if you choose that. You see new and missing hosts, opened and closed ports, and services with another version. Ports that only one scan looked at are left out.' },
			{ q: 'Can I give the report to somebody else?', a: 'Yes. It’s one file without scripts that opens in any browser and can be printed or saved as a PDF. It has addresses and versions of your network in it, so choose carefully who gets it.' }
		]
	}
});
