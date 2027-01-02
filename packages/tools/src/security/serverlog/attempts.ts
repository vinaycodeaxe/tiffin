/**
 * Requests that nobody makes by accident: for files with passwords in them, for weak spots of well-known programs, or
 * with commands in the address. The telling words have a dot in the middle here and are only put together when a log is
 * read. Otherwise, antivirus programs would take this list for what it looks for.
 */
import { uiLabel } from '@tiffin/core';

export type Aim = 'files' | 'signIn' | 'database' | 'outside' | 'script' | 'command' | 'backdoor' | 'program';
export const AIMS: Record<Aim, string> = {
	files: uiLabel('Secret files and backups'),
	signIn: uiLabel('Sign-in and admin pages'),
	database: uiLabel('Database commands'),
	outside: uiLabel('Files outside the website'),
	script: uiLabel('Scripts in the address'),
	command: uiLabel('Commands for the server'),
	backdoor: uiLabel('Back doors of others'),
	program: uiLabel('Programs that look for weak spots')
};

const whole = (...parts: string[]) => parts.join('|').replaceAll('·', '');
const pattern = (...parts: string[]) => new RegExp(whole(...parts), 'i');

/** In the address after it was decoded and made lower case. The first one that fits says what it's about. */
const PATTERNS: [Aim, RegExp][] = [
	['database', pattern(
		'uni·on(?: all| distinct)? sel·ect',
		'information_sch·ema',
		"['\"`] ?(?:or|and|\\|\\||&&) ?['\"`(]*\\w+['\"`)]* ?(?:=|like|<|>)",
		'(?:sl·eep|bench·mark|pg_sl·eep|wait·for de·lay)[ (]',
		'(?:extract·value|update·xml|load_f·ile|into out·file|group_con·cat) ?\\(?',
		"['\"];? ?(?:dr·op|ins·ert|del·ete|upd·ate|ex·ec) ",
		'order by \\d+ ?(?:--|#|$)',
		'sel·ect (?:\\*|\\w+\\(|[\\w.]+ ?, ?[\\w.]+|@@|null)',
		'(?:\\d|[\'"]) ?(?:--|#|;)[ -]*$'
	)],
	['command', pattern(
		'\\$\\{?(?:jn·di|\\$\\{(?:lower|upper|::-|env:))',
		'[;|&`\\n] ?(?:w·get|cu·rl|ba·sh|s·h|na·sh|busy·box|ch·mod|cat|id|una·me|who·ami|ping|nc|py·thon\\d?|pe·rl|power·shell|cm·d)(?:[ ;|&`/]|$)',
		'\\$\\((?:w·get|cu·rl|id|who·ami|ping|cat|sleep)',
		'/bin/(?:ba|da|a)?s·h',
		'(?:cm·d|ex·ec|comm·and|exe·cute)=',
		'(?:ev·al|ass·ert|sys·tem|shell_ex·ec|pass·thru|call_user_f·unc|base64_de·code) ?\\(',
		'php://(?:inp·ut|fil·ter)|(?:allow_url_inc·lude|auto_prepend_f·ile)|expect://|data://text',
		'think(?:\\\\|/)(?:app|request)|invokef·unction|class\\.mod·ule\\.class·loader',
		'eval-st·din\\.php|/cgi-bin/(?:lu·ci|view·cgi|\\.|%|.{0,20}\\.s·h)',
		'/(?:boa·form|goform|hn·ap1|set·up\\.cgi|gpon·form|device\\.rsp|sdk/webl·anguage|picsdesc\\.xml|wanipcn\\.xml|solr/admin/.{0,40}config|_ignition/execute|console/images|autodiscover/autodiscover\\.json\\?|owa/auth/x|mgmt/tm/util|vendor/phpun·it)',
		'() ?\\{ ?:;'.replace(/[()]/g, '\\$&')
	)],
	['outside', pattern(
		'(?:^|[/\\\\=.])\\.\\.(?:[/\\\\;]|$)',
		'/etc/(?:pass·wd|sha·dow|hosts|issue)',
		'/proc/self/|/var/log/|/root/\\.',
		'(?:win|boot|system)\\.ini|windows[/\\\\]system32',
		'(?:file|path|page|include|template|doc)=(?:/|[a-z]:|file:)'
	)],
	['script', pattern(
		'<(?:/)?(?:sc·ript|ifr·ame|svg|img|body|embed|object)',
		'(?:on(?:er·ror|lo·ad|cl·ick|mouse·over|fo·cus)) ?=',
		'java·script:',
		'(?:al·ert|pro·mpt|con·firm) ?[(`]\\d?',
		'document\\.(?:coo·kie|loc·ation|wr·ite)'
	)],
	['backdoor', pattern(
		'/(?:c·99|r·57|w·so\\d*|b·374k|alf·a(?:cgi)?\\w*|sh·ell\\d*|she·ll\\w{0,3}|cmd\\d*|mar·ijuana|indo·xploit|mini·shell|web·shell|0by·te|gel·4y|up·loader?|filemanager/dialog|wp-conf·lg|radio|moon|about_|xmrlpc|lock360|chosen|ws\\d*|x+|[a-z0-9]{1,2})\\.(?:php[57s]?|phtml|aspx?|jspx?)(?:$|\\?)',
		'/\\.well-known/.{0,40}\\.php|/wp-(?:content|includes)/(?:uploads|images|css|fonts|js)/.{0,80}\\.php|/alf·a'
	)],
	['files', pattern(
		'/\\.e·nv(?:$|[./?_~-])|/\\.g·it(?:/|$|\\?|ignore|-cred)|/\\.sv·n|/\\.h·g(?:/|$)|/\\.a·ws|/\\.s·sh|/\\.do·cker|/\\.ht(?:pass·wd|ac·cess)|/\\.ds_store|/\\.vs·code|/\\.id·ea|/\\.npm·rc|/\\.bash_|/\\.ku·be|/\\.config|/\\.sec·rets?',
		'/id_(?:r·sa|ed25519|dsa)|/(?:cred·entials|sec·rets?|pass·words?)(?:\\.\\w+)?(?:$|\\?)',
		'(?:wp-conf·ig|/(?:configuration|config|settings|database|db|local|secrets?))\\.(?:php|inc|json|ya?ml|xml|env|ini|toml)(?:[.~_-]\\w*|$)',
		'\\.(?:sql|bak|old|orig|save|swp|dump|mdb|sqlite3?|pem|ppk|pfx|p12)(?:\\.(?:gz|zip|bz2|xz))?(?:$|\\?)',
		'/(?:back·up|www|site|html|public_html|wwwroot|web|db|dump|old|archive|[\\w-]+\\.[a-z]{2,6})\\.(?:zip|rar|7z|tar|tgz|tar\\.gz)(?:$|\\?)',
		'/(?:php·info|info|test|i|pi|p)\\.php(?:$|\\?)|/server-(?:status|info)|/actuator|/(?:debug|telescope|_profiler)(?:$|[/?.])|/(?:elmah\\.axd|trace\\.axd|web\\.config|appsettings|composer\\.(?:json|lock)|package-lock|docker-compose|dockerfile|jenkinsfile|\\.travis|swagger|api-docs|graphql\\?|v2/_catalog|_cat/indices|heapdump)'
	)],
	['signIn', pattern(
		'/wp-log·in|/xml·rpc\\.php|/wp-ad·min(?:/|$)',
		'/(?:php·my·admin|pma|my·admin|adm·iner|mysql·admin|db·admin|phppg·admin)',
		'/(?:administr·ator|admin|manager/(?:html|text)|cpanel|webmail|roundcube|owa|ecp|remote/log·in|dana-na|global-protect|vpn|sslvpn|\\+cscoe\\+|geoserver|portal|webadmin|siteadmin|backend|(?:\\w+/)*(?:log[-_]?·in|sign[-_]?·in|sessions?|authenticate)(?:\\.\\w+)?)(?:/|$|\\?|\\.)'
	)]
];
/** Programs that say openly that they look for weak spots. */
const PROGRAMS = pattern('sql·map|nik·to|nm·ap|mass·can|zg·rab|nuc·lei|gob·uster|dirb·uster|dir·search|ff·uf|feroxb·uster|wps·can|joom·scan|acu·netix|net·sparker|nes·sus|open·vas|qual·ys|w3·af|arach·ni|wf·uzz|zmeu|mor·feus|jaeles|burp·suite|owasp·|ly·nx/scan|l9ex·plore|libredtail|censys|shodan|internet-measurement|expanse|palo ?alto|netsystems|odin|leakix');

/** Whether an address needs a closer look at all. Nearly all of them don't, and that saves most of the time. */
const PLAIN = /^\/[a-z0-9/_-]*(?:\.(?:html?|css|js|mjs|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|map|txt|xml|mp4|webm|pdf))?$/i;
const PLAIN_QUERY = /^[a-z0-9_=&.-]*$/i;

const decoded = (text: string): string => {
	let now = text;
	// Some are encoded twice, to get past a first look.
	for (let i = 0; i < 2 && /%[0-9a-f]{2}|\\x[0-9a-f]{2}/i.test(now); i++) now = now.replace(/%([0-9a-f]{2})|\\x([0-9a-f]{2})/gi, (_, a: string | undefined, b: string | undefined) => String.fromCharCode(parseInt((a ?? b)!, 16)));
	return now.replace(/\+/g, ' ').replace(/\/\*.*?\*\//g, ' ').replace(/[ \t]+/g, ' ').toLowerCase();
};

/** What somebody was after, or undefined when it looks like a normal request. */
export function aimOf(path: string, method = 'GET'): Aim | undefined {
	const mark = path.indexOf('?');
	const plain = mark < 0 ? PLAIN.test(path) : PLAIN.test(path.slice(0, mark)) && PLAIN_QUERY.test(path.slice(mark + 1));
	const text = plain ? path.toLowerCase() : decoded(path);
	for (const [aim, looks] of PATTERNS) {
		// An address of letters and numbers only can't hold any of these.
		if (plain && (aim === 'database' || aim === 'script' || aim === 'outside')) continue;
		if (!looks.test(text)) continue;
		// Looking at a sign-in page is normal. Sending something there can be.
		if (aim === 'signIn' && !WELL_KNOWN.test(text)) return method === 'POST' ? 'signIn' : undefined;
		return aim;
	}
	return undefined;
}
/** Sign-in pages of programs that most sites don't have, so looking for them already says enough. */
const WELL_KNOWN = pattern('/wp-log·in|/xml·rpc|/wp-ad·min|my·admin|/pma|adm·iner|manager/|cpanel|dana-na|cscoe|geoserver|/administr·ator|remote/log·in|/ecp|/owa');
/** What may be somebody's own sign-in page. One or two people who mistype a password are no attempt. */
export const isOwnSignIn = (path: string): boolean => !WELL_KNOWN.test(path);
export const isScanner = (agent: string): boolean => PROGRAMS.test(agent);

/** What a server's answer means for somebody who tries to get in. */
export type Answer = 'yes' | 'moved' | 'refused' | 'missing' | 'failed';
export function answerOf(status: number): Answer {
	if (status >= 200 && status < 300) return 'yes';
	if (status >= 300 && status < 400) return 'moved';
	if (status === 404 || status === 410) return 'missing';
	return status >= 500 ? 'failed' : 'refused';
}
