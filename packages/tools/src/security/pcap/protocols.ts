/** Names of protocols, ports and numbers. They're the same in every language. */

/** Every protocol by its number here. The index keeps one for each packet. */
export const protocols: string[] = [];
const filters = new Map<string, number[]>();
/** `filter`: how Wireshark's filter language calls it, if not by its name in small letters. */
function add(name: string, ...filter: string[]): number {
	const id = protocols.push(name) - 1;
	for (const word of filter.length ? filter : [name.toLowerCase()]) filters.set(word, [...(filters.get(word) ?? []), id]);
	return id;
}
/** The protocols that a word in a filter stands for. */
export const protocolsNamed = (word: string): readonly number[] | undefined => filters.get(word);
/** The word for a protocol in a filter. */
export const filterWord = (id: number): string => [...filters].find(([, ids]) => ids.includes(id))![0];

export const P = {
	other: add('Other', 'data'),
	ethernet: add('Ethernet', 'eth'),
	arp: add('ARP'),
	ipv4: add('IPv4', 'ip'),
	ipv6: add('IPv6'),
	icmp: add('ICMP'),
	icmpv6: add('ICMPv6'),
	igmp: add('IGMP'),
	tcp: add('TCP'),
	udp: add('UDP'),
	sctp: add('SCTP'),
	gre: add('GRE'),
	esp: add('ESP'),
	ah: add('AH'),
	ospf: add('OSPF'),
	eigrp: add('EIGRP'),
	pim: add('PIM'),
	vrrp: add('VRRP'),
	wifi: add('Wi-Fi', 'wlan'),
	eapol: add('EAPOL'),
	lldp: add('LLDP'),
	cdp: add('CDP'),
	stp: add('STP'),
	lacp: add('LACP'),
	pppoe: add('PPPoE', 'pppoed', 'pppoe'),
	ppp: add('PPP'),
	mpls: add('MPLS'),
	macsec: add('MACsec'),
	ptp: add('PTP'),
	profinet: add('PROFINET', 'pn_dcp', 'pn_rt'),
	ethercat: add('EtherCAT', 'ecat'),
	wol: add('Wake-on-LAN', 'wol'),
	ipx: add('IPX'),
	llc: add('LLC'),
	usb: add('USB'),
	bluetooth: add('Bluetooth', 'bluetooth', 'hci_h4'),
	zigbee: add('802.15.4', 'wpan'),
	can: add('CAN'),
	dns: add('DNS'),
	mdns: add('mDNS'),
	llmnr: add('LLMNR'),
	nbns: add('NBNS'),
	nbds: add('NetBIOS', 'nbdgm'),
	dhcp: add('DHCP'),
	dhcpv6: add('DHCPv6'),
	http: add('HTTP'),
	http2: add('HTTP/2', 'http2'),
	websocket: add('WebSocket'),
	tls: add('TLS', 'tls', 'ssl'),
	dtls: add('DTLS'),
	quic: add('QUIC'),
	ssh: add('SSH'),
	telnet: add('Telnet'),
	ftp: add('FTP'),
	ftpData: add('FTP data', 'ftp-data'),
	tftp: add('TFTP'),
	smtp: add('SMTP'),
	pop3: add('POP3', 'pop', 'pop3'),
	imap: add('IMAP'),
	nntp: add('NNTP'),
	ldap: add('LDAP'),
	kerberos: add('Kerberos'),
	smb: add('SMB', 'smb', 'smb2', 'nbss'),
	rpc: add('DCE/RPC', 'dcerpc'),
	nfs: add('NFS'),
	sunrpc: add('RPC'),
	rdp: add('RDP'),
	vnc: add('VNC'),
	x11: add('X11'),
	mysql: add('MySQL'),
	postgres: add('PostgreSQL', 'pgsql'),
	mssql: add('SQL Server', 'tds'),
	oracle: add('Oracle', 'tns'),
	mongodb: add('MongoDB', 'mongo'),
	redis: add('Redis', 'resp', 'redis'),
	memcached: add('Memcached', 'memcache'),
	elasticsearch: add('Elasticsearch'),
	mqtt: add('MQTT'),
	amqp: add('AMQP'),
	coap: add('CoAP'),
	ntp: add('NTP'),
	snmp: add('SNMP'),
	syslog: add('Syslog'),
	ssdp: add('SSDP'),
	wsd: add('WS-Discovery', 'wsdd'),
	radius: add('RADIUS'),
	tacacs: add('TACACS+', 'tacplus'),
	sip: add('SIP'),
	rtsp: add('RTSP'),
	rtmp: add('RTMP', 'rtmpt'),
	stun: add('STUN'),
	rtp: add('RTP', 'rtp', 'rtcp', 'srtp'),
	irc: add('IRC'),
	xmpp: add('XMPP'),
	bittorrent: add('BitTorrent'),
	wireguard: add('WireGuard', 'wg'),
	openvpn: add('OpenVPN'),
	ipsec: add('IKE', 'isakmp'),
	l2tp: add('L2TP'),
	pptp: add('PPTP'),
	socks: add('SOCKS'),
	vxlan: add('VXLAN'),
	geneve: add('Geneve'),
	gtp: add('GTP'),
	capwap: add('CAPWAP', 'capwap', 'capwap.data'),
	netflow: add('NetFlow', 'cflow'),
	sflow: add('sFlow'),
	bgp: add('BGP'),
	rip: add('RIP'),
	hsrp: add('HSRP'),
	modbus: add('Modbus', 'modbus', 'mbtcp'),
	s7: add('S7', 's7comm', 'cotp'),
	dnp3: add('DNP3'),
	bacnet: add('BACnet'),
	opcua: add('OPC UA', 'opcua'),
	iec104: add('IEC 104', 'iec60870_104'),
	enip: add('EtherNet/IP', 'enip'),
	ipp: add('IPP'),
	printer: add('Printing'),
	rsync: add('rsync'),
	git: add('Git'),
	svn: add('SVN'),
	whois: add('WHOIS'),
	finger: add('Finger'),
	docker: add('Docker'),
	zookeeper: add('ZooKeeper'),
	kafka: add('Kafka'),
	adb: add('ADB'),
	pcp: add('NAT-PMP', 'nat-pmp', 'portcontrol'),
	dropbox: add('Dropbox', 'db-lsp-disc', 'dropbox'),
	steam: add('Steam', 'steam_ihs_discovery')
} as const;

const T = 1;
const U = 2;
/** What usually runs on a port. It's only a guess, so what the bytes say comes first. */
const PORTS: [port: number, transport: number, protocol: number][] = [
	[20, T, P.ftpData], [21, T, P.ftp], [22, T, P.ssh], [23, T, P.telnet], [25, T, P.smtp], [43, T, P.whois], [49, T, P.tacacs], [53, T | U, P.dns], [67, U, P.dhcp], [68, U, P.dhcp], [69, U, P.tftp], [79, T, P.finger], [80, T, P.http],
	[88, T | U, P.kerberos], [102, T, P.s7], [110, T, P.pop3], [111, T | U, P.sunrpc], [119, T, P.nntp], [123, U, P.ntp], [135, T, P.rpc], [137, U, P.nbns], [138, U, P.nbds], [139, T, P.smb], [143, T, P.imap], [161, U, P.snmp], [162, U, P.snmp],
	[179, T, P.bgp], [194, T, P.irc], [319, U, P.ptp], [320, U, P.ptp], [389, T | U, P.ldap], [443, T, P.tls], [443, U, P.quic], [445, T, P.smb], [465, T, P.tls], [500, U, P.ipsec], [502, T, P.modbus], [514, U, P.syslog], [515, T, P.printer], [520, U, P.rip], [546, U, P.dhcpv6], [547, U, P.dhcpv6],
	[554, T, P.rtsp], [587, T, P.smtp], [631, T | U, P.ipp], [636, T, P.tls], [853, T, P.tls], [873, T, P.rsync], [993, T, P.tls], [995, T, P.tls], [1080, T, P.socks], [1194, T | U, P.openvpn], [1433, T, P.mssql], [1434, U, P.mssql], [1521, T, P.oracle], [1701, U, P.l2tp], [1723, T, P.pptp], [1812, U, P.radius], [1813, U, P.radius],
	[1883, T, P.mqtt], [1900, U, P.ssdp], [1935, T, P.rtmp], [1985, U, P.hsrp], [2049, T | U, P.nfs], [2055, U, P.netflow], [2152, U, P.gtp], [2123, U, P.gtp], [2181, T, P.zookeeper], [2375, T, P.docker], [2404, T, P.iec104], [3268, T, P.ldap], [3306, T, P.mysql], [3389, T | U, P.rdp], [3478, U, P.stun], [3690, T, P.svn], [3702, U, P.wsd],
	[4500, U, P.ipsec], [4739, U, P.netflow], [4789, U, P.vxlan], [4840, T, P.opcua], [5060, T | U, P.sip], [5061, T, P.tls], [5222, T, P.xmpp], [5246, U, P.capwap], [5247, U, P.capwap], [5351, U, P.pcp], [5353, U, P.mdns], [5355, U, P.llmnr], [5432, T, P.postgres], [5555, T, P.adb], [5672, T, P.amqp], [5683, U, P.coap], [5900, T, P.vnc], [5901, T, P.vnc], [6000, T, P.x11], [6081, U, P.geneve], [6343, U, P.sflow], [6379, T, P.redis],
	[6667, T, P.irc], [6881, T | U, P.bittorrent], [8000, T, P.http], [8008, T, P.http], [8080, T, P.http], [8443, T, P.tls], [8883, T, P.tls], [9092, T, P.kafka], [9100, T, P.printer], [9200, T, P.elasticsearch], [9418, T, P.git], [11211, T | U, P.memcached], [17500, U, P.dropbox], [20000, T | U, P.dnp3], [27017, T, P.mongodb], [27036, U, P.steam], [44818, T | U, P.enip], [47808, U, P.bacnet], [51820, U, P.wireguard]
];
const byPort = new Map(PORTS.flatMap(([port, transport, protocol]) => [T, U].filter((t) => t & transport).map((t) => [t * 65_536 + port, protocol] as const)));
/** The lower port is usually the server's. */
export const guessByPort = (udp: boolean, a: number, b: number): number | undefined => {
	const t = (udp ? U : T) * 65_536;
	return byPort.get(t + Math.min(a, b)) ?? byPort.get(t + Math.max(a, b));
};

export const IP_PROTOCOLS: Record<number, string> = {
	0: 'IPv6 hop-by-hop', 1: 'ICMP', 2: 'IGMP', 4: 'IPv4', 6: 'TCP', 8: 'EGP', 9: 'IGP', 17: 'UDP', 27: 'RDP', 33: 'DCCP', 41: 'IPv6', 43: 'IPv6 routing', 44: 'IPv6 fragment', 46: 'RSVP', 47: 'GRE', 50: 'ESP', 51: 'AH', 58: 'ICMPv6', 59: 'IPv6 no next header', 60: 'IPv6 destination options', 88: 'EIGRP', 89: 'OSPF', 94: 'IPIP',
	97: 'EtherIP', 103: 'PIM', 108: 'IPComp', 112: 'VRRP', 115: 'L2TP', 132: 'SCTP', 135: 'Mobility', 136: 'UDP-Lite', 137: 'MPLS'
};
export const IP_TO_PROTOCOL: Record<number, number> = { 1: P.icmp, 2: P.igmp, 6: P.tcp, 17: P.udp, 47: P.gre, 50: P.esp, 51: P.ah, 58: P.icmpv6, 88: P.eigrp, 89: P.ospf, 103: P.pim, 112: P.vrrp, 115: P.l2tp, 132: P.sctp };

export const ETHERTYPES: Record<number, string> = {
	0x0800: 'IPv4', 0x0806: 'ARP', 0x0842: 'Wake-on-LAN', 0x2000: 'CDP', 0x22ea: 'SRP', 0x8035: 'RARP', 0x809b: 'AppleTalk', 0x80f3: 'AARP', 0x8100: 'VLAN (802.1Q)', 0x8137: 'IPX', 0x86dd: 'IPv6', 0x8808: 'Flow control', 0x8809: 'LACP', 0x8847: 'MPLS', 0x8848: 'MPLS multicast', 0x8863: 'PPPoE discovery', 0x8864: 'PPPoE session', 0x887b: 'HomePlug 1.0',
	0x888e: 'EAPOL', 0x8892: 'PROFINET', 0x889a: 'HyperSCSI', 0x88a2: 'ATA over Ethernet', 0x88a4: 'EtherCAT', 0x88a8: 'VLAN (802.1ad)', 0x88ab: 'POWERLINK', 0x88b8: 'GOOSE', 0x88ba: 'Sampled values', 0x88c7: '802.11r', 0x88cc: 'LLDP', 0x88cd: 'SERCOS III', 0x88e1: 'HomePlug AV', 0x88e3: 'MRP', 0x88e5: 'MACsec', 0x88e7: 'PBB', 0x88f7: 'PTP', 0x88fb: 'PRP', 0x8902: 'CFM',
	0x8906: 'FCoE', 0x8914: 'FIP', 0x8915: 'RoCE', 0x891d: 'TTEthernet', 0x893a: 'IEEE 1905', 0x890d: 'TDLS', 0x9000: 'Loopback test', 0x9100: 'VLAN (double)'
};
export const ETHER_TO_PROTOCOL: Record<number, number> = { 0x0800: P.ipv4, 0x86dd: P.ipv6, 0x0806: P.arp, 0x8035: P.arp, 0x888e: P.eapol, 0x88c7: P.eapol, 0x88cc: P.lldp, 0x2000: P.cdp, 0x8809: P.lacp, 0x8847: P.mpls, 0x8848: P.mpls, 0x8863: P.pppoe, 0x8864: P.pppoe, 0x88e5: P.macsec, 0x88f7: P.ptp, 0x8892: P.profinet, 0x88a4: P.ethercat, 0x0842: P.wol, 0x8137: P.ipx };

export const LINKS: Record<number, string> = {
	0: 'Loopback', 1: 'Ethernet', 6: 'Token Ring', 9: 'PPP', 10: 'FDDI', 12: 'Raw IP', 14: 'Raw IP', 50: 'PPP', 51: 'PPPoE', 101: 'Raw IP', 104: 'Cisco HDLC', 105: 'Wi-Fi', 107: 'Frame Relay', 108: 'Loopback', 113: 'Linux cooked', 117: 'OpenBSD pflog', 119: 'Wi-Fi with Prism header', 127: 'Wi-Fi with radiotap header', 149: 'macOS pktap', 163: 'Wi-Fi with AVS header', 187: 'Bluetooth HCI', 189: 'USB (Linux)', 192: 'PPI', 195: 'IEEE 802.15.4',
	201: 'Bluetooth HCI', 215: 'IEEE 802.15.4', 220: 'USB (Linux)', 227: 'CAN', 228: 'IPv4', 229: 'IPv6', 230: 'IEEE 802.15.4', 239: 'Linux nflog', 249: 'USB (Windows)', 251: 'Bluetooth LE', 254: 'Bluetooth Linux monitor', 256: 'Bluetooth LE', 258: 'macOS pktap', 266: 'USB (macOS)', 276: 'Linux cooked v2'
};
