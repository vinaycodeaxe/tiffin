/** What the events mean that matter for security, and the codes in them. The sentences are our own. */
import { uiLabel } from '@tiffin/core';

/** Where an event comes from, shortened. Event IDs only mean something together with that. */
const SOURCES = new Map(Object.entries({
	'microsoft-windows-security-auditing': 'security',
	'microsoft-windows-eventlog': 'log',
	eventlog: 'start',
	'service control manager': 'services',
	'microsoft-windows-kernel-power': 'start',
	'microsoft-windows-kernel-general': 'kernel',
	user32: 'start',
	'microsoft-windows-powershell': 'powershell',
	'microsoft-windows-taskscheduler': 'tasks',
	'microsoft-windows-terminalservices-localsessionmanager': 'sessions',
	'microsoft-windows-terminalservices-remoteconnectionmanager': 'sessions',
	'microsoft-windows-windows defender': 'defender',
	'microsoft-windows-sysmon': 'sysmon',
	'microsoft-windows-windows firewall with advanced security': 'firewall',
	'microsoft-windows-wmi-activity': 'wmi',
	msiinstaller: 'installer',
	'application error': 'crash',
	'application hang': 'crash'
}));

export interface Known {
	/** One sentence: what happened, and when it's worth a second look. */
	means: string;
	/** What the security summary lists. */
	part?: 'account' | 'program' | 'protection';
}

const MEANS: [means: string, where: Record<string, number[]>, part?: Known['part']][] = [
	// Signing in
	[uiLabel('Somebody or a program signed in.'), { security: [4624] }],
	[uiLabel('A sign-in failed.'), { security: [4625, 4771, 4777] }],
	[uiLabel('Somebody signed out.'), { security: [4634, 4647], sessions: [23] }],
	[uiLabel('A program used the name and password of another account, as with “Run as”.'), { security: [4648] }],
	[uiLabel('An account with administrator rights signed in.'), { security: [4672] }],
	[uiLabel('This computer checked the password of an account (NTLM).'), { security: [4776] }],
	[uiLabel('An account signed in to the domain (Kerberos).'), { security: [4768, 4770] }],
	[uiLabel('An account asked for a service in the domain (Kerberos).'), { security: [4769] }],
	[uiLabel('Somebody signed in at the computer or with Remote Desktop.'), { sessions: [21, 22] }],
	[uiLabel('A remote session was connected.'), { security: [4778], sessions: [25, 1149] }],
	[uiLabel('A remote session was disconnected.'), { security: [4779], sessions: [24, 39, 40] }],
	[uiLabel('The screen was locked or unlocked.'), { security: [4800, 4801, 4802, 4803] }],
	[uiLabel('An account was locked after too many failed sign-ins.'), { security: [4740] }, 'account'],
	[uiLabel('An account was unlocked.'), { security: [4767] }, 'account'],
	// Accounts and groups
	[uiLabel('An account was created.'), { security: [4720] }, 'account'],
	[uiLabel('An account was turned on.'), { security: [4722] }, 'account'],
	[uiLabel('An account was turned off.'), { security: [4725] }, 'account'],
	[uiLabel('An account was deleted.'), { security: [4726] }, 'account'],
	[uiLabel('An account was changed.'), { security: [4738] }, 'account'],
	[uiLabel('An account got another name.'), { security: [4781] }, 'account'],
	[uiLabel('Somebody tried to change their own password.'), { security: [4723] }, 'account'],
	[uiLabel('Somebody tried to set the password of another account.'), { security: [4724, 4794] }, 'account'],
	[uiLabel('An account was added to a group, which can give it more rights.'), { security: [4728, 4732, 4756] }, 'account'],
	[uiLabel('An account was removed from a group.'), { security: [4729, 4733, 4757] }, 'account'],
	[uiLabel('A group was created, changed or deleted.'), { security: [4727, 4730, 4731, 4734, 4735, 4737, 4754, 4755, 4758] }, 'account'],
	[uiLabel('The account of a computer was created, changed or deleted.'), { security: [4741, 4742, 4743] }, 'account'],
	[uiLabel('The rights of an account were changed.'), { security: [4704, 4705, 4717, 4718] }, 'account'],
	[uiLabel('A program looked up which accounts belong to a group.'), { security: [4798, 4799] }],
	// What runs
	[uiLabel('A program was started.'), { security: [4688], sysmon: [1] }],
	[uiLabel('A program ended.'), { security: [4689], sysmon: [5] }],
	[uiLabel('A service was installed. Services run by themselves, often with all rights, so make sure you know the program.'), { security: [4697], services: [7045] }, 'program'],
	[uiLabel('The start of a service was changed, as from manual to automatic.'), { services: [7040] }],
	[uiLabel('A service was started or stopped.'), { services: [7035, 7036] }],
	[uiLabel('A service stopped unexpectedly or couldn’t start.'), { services: [7000, 7009, 7011, 7022, 7023, 7024, 7031, 7032, 7034] }],
	[uiLabel('A scheduled task was created. It starts a program by itself, so make sure you know it.'), { security: [4698], tasks: [106] }, 'program'],
	[uiLabel('A scheduled task was changed, turned on or off, or deleted.'), { security: [4699, 4700, 4701, 4702], tasks: [140, 141, 142] }, 'program'],
	[uiLabel('A program was set up to start by itself when something happens (WMI).'), { wmi: [5861], sysmon: [19, 20, 21] }, 'program'],
	[uiLabel('A program was installed or removed.'), { installer: [1033, 1034, 11707, 11724] }],
	[uiLabel('PowerShell ran these commands.'), { powershell: [4103, 4104] }],
	[uiLabel('A program crashed or stopped responding.'), { crash: [1000, 1001, 1002] }],
	[uiLabel('A driver was loaded.'), { sysmon: [6] }],
	[uiLabel('A program reached into the memory of another one. Antivirus programs do that, and so does malware.'), { sysmon: [8, 10, 25] }],
	// Files and the network
	[uiLabel('A file or another object was opened that Windows watches.'), { security: [4656, 4661, 4662, 4663] }],
	[uiLabel('A file or another object was deleted that Windows watches.'), { security: [4660], sysmon: [23, 26] }],
	[uiLabel('A file was created.'), { sysmon: [11, 15] }],
	[uiLabel('A value in the registry was changed.'), { security: [4657], sysmon: [12, 13, 14] }],
	[uiLabel('Permissions were changed.'), { security: [4670] }],
	[uiLabel('A shared folder was used.'), { security: [5140, 5145] }],
	[uiLabel('A shared folder was set up, changed or removed.'), { security: [5142, 5143, 5144] }],
	[uiLabel('A program connected to another computer.'), { security: [5156], sysmon: [3] }],
	[uiLabel('A program opened a port on this computer.'), { security: [5154, 5158] }],
	[uiLabel('A program asked for the address of a name (DNS).'), { sysmon: [22] }],
	[uiLabel('Saved passwords were read. Programs do that to sign in by themselves.'), { security: [5379] }],
	[uiLabel('A new device was connected.'), { security: [6416] }],
	// Protection
	[uiLabel('A log was cleared. Normal work hardly ever needs that.'), { log: [1102, 104] }, 'protection'],
	[uiLabel('The log is full, so new events can be missing.'), { log: [1104] }, 'protection'],
	[uiLabel('The settings for which events Windows writes down were changed.'), { security: [4719] }, 'protection'],
	[uiLabel('The settings for which events Windows writes down were changed.'), { security: [4907, 4902, 4912], sysmon: [16] }],
	[uiLabel('Windows used an encryption key.'), { security: [5058, 5059, 5061] }],
	[uiLabel('A rule for the whole domain was changed, such as the one for passwords.'), { security: [4713, 4739, 4706, 4707] }, 'protection'],
	[uiLabel('Something in the directory of the domain was changed.'), { security: [5136, 5137, 5138, 5139, 5141] }],
	[uiLabel('Windows Firewall blocked a connection.'), { security: [5152, 5157, 5031] }],
	[uiLabel('The rules or settings of Windows Firewall were changed.'), { security: [4946, 4947, 4948, 4950, 5025], firewall: [2002, 2003, 2004, 2005, 2006, 2033, 2071, 2097] }],
	[uiLabel('Microsoft Defender found malware.'), { defender: [1006, 1116] }, 'protection'],
	[uiLabel('Microsoft Defender did something about malware.'), { defender: [1007, 1117] }],
	[uiLabel('Microsoft Defender couldn’t remove malware.'), { defender: [1008, 1118, 1119] }, 'protection'],
	[uiLabel('The protection of Microsoft Defender was turned off.'), { defender: [5001, 5010, 5012] }, 'protection'],
	[uiLabel('The settings of Microsoft Defender were changed.'), { defender: [5004, 5007] }],
	// The computer
	[uiLabel('Windows started.'), { security: [4608], start: [6005, 6009], kernel: [12] }],
	[uiLabel('Windows was shut down or restarted.'), { start: [6006, 1074], kernel: [13], log: [1100] }],
	[uiLabel('Windows ended without being shut down, as in a crash or a power cut.'), { start: [6008, 41] }],
	[uiLabel('The clock was set. Windows does that by itself too.'), { security: [4616], kernel: [1] }]
];

const KNOWN = new Map<string, Known>();
for (const [means, where, part] of MEANS) for (const [source, ids] of Object.entries(where)) for (const id of ids) KNOWN.set(`${source}:${id}`, { means, part });

export const known = (source: string, id: number): Known | undefined => KNOWN.get(`${SOURCES.get(source.toLowerCase()) ?? ''}:${id}`);
/** Whether the source is one that events are known of, so that others don't need a look for each of their events. */
export const knownSource = (source: string): string => SOURCES.get(source.toLowerCase()) ?? '';
export const knownCount = KNOWN.size;

/** Accounts and groups that are the same on every Windows computer. */
const IDENTITIES = new Map(Object.entries({
	'S-1-0-0': 'NULL SID',
	'S-1-1-0': 'Everyone',
	'S-1-5-7': 'ANONYMOUS LOGON',
	'S-1-5-11': 'Authenticated Users',
	'S-1-5-18': 'SYSTEM',
	'S-1-5-19': 'LOCAL SERVICE',
	'S-1-5-20': 'NETWORK SERVICE',
	'S-1-5-32-544': 'Administrators',
	'S-1-5-32-545': 'Users',
	'S-1-5-32-546': 'Guests',
	'S-1-5-32-547': 'Power Users',
	'S-1-5-32-551': 'Backup Operators',
	'S-1-5-32-555': 'Remote Desktop Users',
	'S-1-5-32-580': 'Remote Management Users'
}));
const RELATIVE: Record<string, string> = { 500: 'Administrator', 501: 'Guest', 502: 'krbtgt', 512: 'Domain Admins', 513: 'Domain Users', 514: 'Domain Guests', 515: 'Domain Computers', 516: 'Domain Controllers', 518: 'Schema Admins', 519: 'Enterprise Admins' };
export const identity = (sid: string): string | undefined => IDENTITIES.get(sid) ?? (/^S-1-5-21-\d+-\d+-\d+-\d+$/.test(sid) ? RELATIVE[sid.slice(sid.lastIndexOf('-') + 1)] : undefined);

/** Words that Windows keeps as numbers in events, for the ones that come up most. */
const WORDS = new Map(
	`1537 delete|1538 read permissions|1539 change permissions|1540 take ownership|1541 synchronize|1792 changed, but not shown|1793 –|1794 never|1795 enabled|1796 disabled|1797 all|1798 none|1801 granted by|1805 not granted|1832 Identification|1833 Impersonation|1840 Delegation|1842 yes|1843 no|1904 new registry value|1905 changed registry value|1906 deleted registry value|1936 full token (1)|1937 full token as administrator (2)|1938 limited token (3)|2048 account enabled|2080 account disabled|2082 no password needed|2084 normal account|2089 password never expires|2096 no preauthentication|2304 error while signing in|2305 account expired|2307 account locked|2308 sign-in type not granted|2309 password expired|2310 account disabled|2311 not at this time|2312 not on this computer|2313 unknown name or wrong password|4416 read|4417 write or add file|4418 append or add folder|4419 read extended attributes|4420 write extended attributes|4421 run or go through|4422 delete inside|4423 read attributes|4424 write attributes|8272 System|8273 Logon/Logoff|8274 Object Access|8275 Privilege Use|8276 Detailed Tracking|8277 Policy Change|8278 Account Management|8279 DS Access|8280 Account Logon|8448 success removed|8449 success added|8450 failure removed|8451 failure added|12288 Security State Change|12290 System Integrity|12544 Logon|12545 Logoff|12546 Account Lockout|12548 Special Logon|12800 File System|12801 Registry|12808 File Share|14592 inbound|14593 outbound`
		.split('|')
		.map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)] as const)
);
export const worded = (text: string): string => (text.includes('%%') ? text.replace(/%%(\d{3,5})/g, (whole, n: string) => WORDS.get(n) ?? whole) : text);
