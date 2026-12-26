/** An email's text, for a .txt or PDF copy. Works on HTML that has already been cleaned and written out again. */
import type { EmailMessage, Person } from './email';
import { formatListNumber } from './list-number';
import type { Block, Span } from './pdf-layout';

/** As in pdf-layout, except that list items bring their own numbers: a list can start anywhere, or count in letters. */
export type EmailBlock = Exclude<Block, { kind: 'list' }> | { kind: 'list'; items: { mark: string; spans: Span[] }[] };
type Style = Omit<Span, 'text'>;

interface Node {
	tag: string;
	attrs: string;
	children: (Node | string)[];
}

const VOID = new Set(['br', 'hr', 'img', 'input', 'col', 'wbr', 'meta', 'link', 'base']);
/** Browsers don't nest elements deeper either. */
const MAX_DEPTH = 512;
/** Each list or quote inside another indents all of its lines again. */
const MAX_INDENTS = 10;
/** Letters after one of these marks are shown backwards: "moc.lapyap" as another address. */
export const straight = (text: string) => text.replace(/[\u202d\u202e]/g, '');
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', apos: "'" };
const decode = (text: string) =>
	straight(text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
		const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : NaN;
		if (!Number.isNaN(code)) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
		return ENTITIES[name!.toLowerCase()] ?? whole;
	}));
/** Read one after another, so that what looks like an attribute inside another one's value isn't taken for it. */
function attribute(node: Node, name: string): string {
	for (const [, key, double, single, bare] of node.attrs.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g))
		if (key!.toLowerCase() === name) return decode(double ?? single ?? bare ?? '');
	return '';
}

/**
 * A browser writes tidy HTML: quotes around every attribute, and a closing tag for all that need one. Other tags are
 * skipped, such as one with millions of attributes, which would need more memory than a pattern gets.
 */
function parse(html: string): Node {
	const root: Node = { tag: '', attrs: '', children: [] };
	const open = [root];
	for (const [, close, name, attrs, text] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:[^<>"]*"[^"]*"){0,999}[^<>"]*)>|<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>]*>|([^<]+|<)/gi)) {
		const parent = open.at(-1)!;
		if (text !== undefined) parent.children.push(decode(text));
		if (name === undefined) continue;
		const tag = name.toLowerCase();
		if (close) {
			let at = open.length - 1;
			while (at > 0 && open[at]!.tag !== tag) at--;
			if (at > 0) open.length = at;
		} else {
			const node: Node = { tag, attrs: attrs!, children: [] };
			parent.children.push(node);
			if (!VOID.has(node.tag) && open.length < MAX_DEPTH) open.push(node);
		}
	}
	return root;
}

function* within(node: Node): Generator<Node> {
	for (const child of node.children)
		if (typeof child !== 'string') {
			yield child;
			yield* within(child);
		}
}

const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.tag === 'br' ? ' ' : node.tag === 'img' ? attribute(node, 'alt') : node.children.map(textOf).join(''));
const tidy = (text: string) => text.replace(/[\s\u00a0]+/g, ' ').trim();
const BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'dt', 'dd', 'li', 'blockquote', 'pre', 'table', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'caption', 'figure', 'figcaption', 'details', 'summary', 'hr', 'address', 'center', 'section', 'article', 'header', 'footer']);
const LAYOUT = new Set(['table', 'ul', 'ol', 'blockquote', 'h1', 'h2', 'h3', 'pre', 'img']);
/** Stops at the first one, before reading any text, so tables inside tables aren't read again for each one around them. */
const laidOut = (node: Node): boolean => node.children.some((child) => typeof child !== 'string' && (LAYOUT.has(child.tag) || laidOut(child)));
/** Newsletters fill space with characters that can't be seen. */
const SEEN = /[^\s\p{Cf}\p{M}]/u;
/** The first thing a node says, or '' when it says nothing. */
function begins(node: Node): string {
	for (const child of node.children) {
		const text = (typeof child === 'string' ? child : child.tag === 'img' ? attribute(child, 'alt') : begins(child)).trim();
		if (SEEN.test(text)) return text;
	}
	return '';
}
/** Whether there's anything to read besides pictures. */
const worded = (node: Node): boolean => node.children.some((child) => (typeof child === 'string' ? SEEN.test(child) : worded(child)));

function listMark(tag: string, type: string, n: number): string {
	if (tag === 'ul') return '•';
	const formats: Record<string, string> = { a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman' };
	return `${formatListNumber(n, n > 0 && n < 4000 ? formats[type] : undefined)}.`;
}

/** Blocks as the lines of a list item or a quote. */
const asLines = (blocks: readonly EmailBlock[]): Span[] =>
	blocks.flatMap((block, i): Span[] => [...(i ? [{ text: '\n' }] : []), ...(block.kind === 'paragraph' || block.kind === 'heading' ? block.spans : [{ text: blocksToText([block]) }])]);

export const blocksFromHtml = (clean: string): EmailBlock[] => blocksOf(parse(clean));

function blocksOf(root: Node): EmailBlock[] {
	const blocks: EmailBlock[] = [];
	let spans: Span[] = [];
	let indents = 0;
	const flush = (make: (spans: Span[]) => EmailBlock = (list) => ({ kind: 'paragraph', spans: list })) => {
		const list = trim(spans);
		spans = [];
		if (list.some((span) => SEEN.test(span.text))) blocks.push(make(list));
	};
	/** What these nodes say, as blocks of their own. */
	const inside = (nodes: readonly (Node | string)[], style: Style): EmailBlock[] => {
		flush();
		const from = blocks.length;
		walk(nodes, style);
		flush();
		return blocks.splice(from);
	};
	/** Newsletters are laid out with tables. Only a table of short plain cells is really one. */
	const dataTable = (table: Node, style: Style): string[][] | null => {
		if (laidOut(table)) return null;
		const rows: string[][] = [];
		for (const node of within(table)) {
			if (node.tag !== 'tr') continue;
			const cells = node.children.filter((cell): cell is Node => typeof cell !== 'string' && (cell.tag === 'td' || cell.tag === 'th'));
			if (cells.some((cell) => tidy(textOf(cell)).length >= 200)) return null;
			const row = cells.map((cell) => tidy(inside(cell.children, style).map((block) => blocksToText([block])).join(' ')));
			if (row.some(Boolean)) rows.push(row);
		}
		const wide = rows.filter((row) => row.filter(Boolean).length > 1).length;
		return rows.length > 1 && wide >= rows.length / 2 ? rows : null;
	};
	/** Text in <pre>, where spaces and line breaks count. */
	const exact = (nodes: readonly (Node | string)[], style: Style) => {
		const newLine = () => {
			if (spans.length && !spans.at(-1)!.text.endsWith('\n')) spans.push({ text: '\n' });
		};
		for (const node of nodes) {
			if (typeof node === 'string') spans.push({ ...style, text: node });
			else if (VOID.has(node.tag)) walk([node], style);
			else {
				if (BLOCKS.has(node.tag)) newLine();
				exact(node.children, node.tag === 'a' ? linked(node, style) : style);
				if (BLOCKS.has(node.tag)) newLine();
			}
		}
	};
	const walk = (nodes: readonly (Node | string)[], style: Style) => {
		for (const node of nodes) {
			if (typeof node === 'string') {
				const text = node.replace(/[ \t\r\n\f\u00a0]+/g, ' ');
				if (text) spans.push({ ...style, text });
				continue;
			}
			// Only HTML that was too much for the page's cleaning still has any of these.
			if (['style', 'script', 'title'].includes(node.tag) || (node.attrs && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attribute(node, 'style')))) continue;
			switch (node.tag) {
				case 'br': spans.push({ ...style, text: '\n' }); continue;
				case 'hr': flush(); blocks.push({ kind: 'rule' }); continue;
				case 'img': {
					const alt = tidy(attribute(node, 'alt'));
					if (alt) spans.push({ ...style, text: `[${alt}]` });
					continue;
				}
				case 'b': case 'strong': walk(node.children, { ...style, bold: true }); continue;
				case 'i': case 'em': walk(node.children, { ...style, italic: true }); continue;
				// Without a sign of it, 10 to the sixth reads as 106, and a price that was struck out as the price.
				case 'sup':
					if (/^[-+\u2212]?\d/.test(begins(node))) spans.push({ ...style, text: '^' });
					walk(node.children, style);
					continue;
				case 's': case 'strike': case 'del': {
					const mark = { ...style, text: begins(node) && '~~' };
					spans.push(mark);
					walk(node.children, style);
					spans.push(mark);
					continue;
				}
				case 'a': {
					const own = linked(node, style);
					walk(node.children, own);
					// Often a picture without a name was all there was to press.
					if (own !== style && !begins(node)) spans.push({ ...own, text: address(own.link!) });
					continue;
				}
				case 'pre': {
					flush();
					exact(node.children, style);
					const text = spanText(spans.splice(0)).replace(/^\n/, '').trimEnd();
					if (text) blocks.push({ kind: 'code', text });
					continue;
				}
				case 'ul': case 'ol': {
					if (indents >= MAX_INDENTS) break;
					indents++;
					const start = parseInt(attribute(node, 'start'), 10);
					const type = attribute(node, 'type');
					let n = Number.isNaN(start) ? 1 : start;
					const items: { mark: string; spans: Span[] }[] = [];
					let loose: (Node | string)[] = [];
					// Mail apps put lists and paragraphs next to the item they belong to, and not only in it.
					const attach = () => {
						const inner = inside(loose, style);
						loose = [];
						const last = items.at(-1);
						for (const block of inner) {
							if (!last) blocks.push(block);
							else for (const span of [{ text: '\n' }, ...asLines([block])]) last.spans.push(span);
						}
					};
					for (const child of node.children) {
						if (typeof child === 'string' || child.tag !== 'li') {
							loose.push(child);
							continue;
						}
						attach();
						const mark = listMark(node.tag, type, n++);
						const lines = asLines(inside(child.children, style));
						if (lines.length) items.push({ mark, spans: lines });
					}
					attach();
					indents--;
					if (items.length) blocks.push({ kind: 'list', items });
					continue;
				}
				case 'table': {
					flush();
					const rows = dataTable(node, style);
					if (!rows) break;
					const caption = node.children.filter((child) => typeof child !== 'string' && child.tag === 'caption');
					for (const block of inside(caption, style)) blocks.push(block);
					blocks.push({ kind: 'table', rows });
					continue;
				}
				case 'blockquote':
					if (indents >= MAX_INDENTS) break;
					indents++;
					for (const block of inside(node.children, style)) blocks.push({ kind: 'quote', spans: asLines([block]) });
					indents--;
					continue;
			}
			const heading = /^h([1-6])$/.exec(node.tag);
			if (BLOCKS.has(node.tag)) flush();
			walk(node.children, heading ? { ...style, bold: undefined } : style);
			if (heading) flush((list) => ({ kind: 'heading', level: Number(heading[1]) as 1, spans: list }));
			else if (BLOCKS.has(node.tag)) flush();
		}
	};
	walk(root.children, {});
	flush();
	return blocks;
}

function linked(node: Node, style: Style): Style {
	const link = attribute(node, 'href').trim();
	return /^(?:https?|mailto|tel):/i.test(link) ? { ...style, link } : style;
}

/** One space between words across spans, and none around line breaks or at either end. */
function trim(spans: Span[]): Span[] {
	const out: Span[] = [];
	let end = '\n';
	for (const span of spans) {
		let text = span.text;
		if (/\s$/.test(end)) text = text.replace(/^ +/, '');
		if (text === '\n') {
			const last = out.at(-1);
			if (last) last.text = last.text.trimEnd();
		}
		if (!text) continue;
		out.push({ ...span, text });
		end = text;
	}
	while (out.length && !out.at(-1)!.text.trim()) out.pop();
	while (out.length && !out[0]!.text.trim()) out.shift();
	if (out.length) out[out.length - 1]!.text = out.at(-1)!.text.trimEnd();
	return out;
}

const address = (link: string) => link.replace(/^(?:mailto|tel):/i, '');

/** What nobody sees, but would break up an address: joiners, fillers, direction and control marks, and spaces as thin as a hair. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u2009\u200a]|(?!\s)\p{Cc}/gu;
/** Dots, and what is one to a browser or looks like one. A narrow space beside them is hard to see. */
const DOTS = '.\u2024\u3002\ufe52\uff0e\uff61\u0660\u06f0\u0701\u0702\ua4f8\ua60e';
const NARROW = '\u2000-\u200a\u202f\u205f';
/** Stands where a link starts and ends while its text is read together with what touches it. */
const EDGE = '\ue000';
const GAP = new RegExp(`(?<![${NARROW}])[${NARROW}]+(?=${EDGE}?[${DOTS}])|(?<=[${DOTS}]${EDGE}?)[${NARROW}]+`, 'g');
/** Only between Latin letters: in Chinese and Japanese 。 ends a sentence, and in Arabic ٠ is a zero. */
const LIKE_DOT = new RegExp(`(?<=[\\p{Script=Latin}\\d]${EDGE}?)[${DOTS}](?=${EDGE}?[\\p{Script=Latin}\\d])`, 'gu');
/** Cyrillic and Greek letters, and the Latin ones they pass for when they stand among Latin letters. */
const LOOKS = 'аеорсухкмтіјѕһԁԛԝӏАВЕКМНОРСТУХІЈЅӀανικορΑΒΕΖΗΙΚΜΝΟΡΤΥΧ';
const LATIN = 'aeopcyxkmtijshdqwlABEKMHOPCTYXIJSIavikopABEZHIKMNOPTYX';
const FOREIGN = '[\\p{Script=Cyrillic}\\p{Script=Greek}]';
const LOOKALIKE = new RegExp(`(?<!${FOREIGN})[${LOOKS}]+(?=${EDGE}?\\p{Script=Latin})|(?<=\\p{Script=Latin}[.${EDGE}]{0,2})[${LOOKS}]+(?!${FOREIGN})`, 'gu');

/** Letters of one alphabet, so that an address is found inside Chinese or Thai, which are written without spaces. */
const LABEL = String.raw`(?:[\p{Script=Latin}\d][\p{Script=Latin}\p{M}\d]*|[^\P{L}\p{Script=Latin}](?:[^\P{L}\p{Script=Latin}]|[\p{M}\d])*)`;
const WORD = new RegExp(`${LABEL}(?:(?:[.@_+%-]|--)${LABEL})*`, 'gu');
/** The rest of a web address. It can have others in it, but doesn't lead to them. */
const PATH = /(?:\/|\?(?=[\w-]+=))[\w~:/?#[\]@!$&'()*+,;=%.-]*/y;

/** What names of sites end in: the usual endings, and new ones that fraud likes. Not .zip and .mov, which are files in most emails. */
const ENDINGS = new Set(
	('com net org edu gov mil int info biz example app dev xyz online site website shop store jobs top club live life today work world space fun pro vip icu buzz cyou cfd sbs bond win ' +
		'bank finance credit loan loans cash money insurance company services solutions network digital agency global news blog media social chat watch games wiki page tech cloud link click support help email').split(' ')
);
/** Without .md, .sh and .py: notes.md, setup.sh and main.py are likelier. But .pl is Poland before Perl, and .ai a site before a drawing. */
const COUNTRIES = new Set(
	('ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu ' +
		'fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ' +
		'ma mc me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw qa re ro rs ru rw sa sb sc sd se sg si sk sl sm sn so sr ss st su sv sx sy sz ' +
		'tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw рф भारत').split(' ')
);
/** Companies, cities and regions with an ending of their own, as in bank.sbi and gov.wales. */
const OWN = new Set(
	('aetna aig alipay allfinanz allstate americanexpress amex anz axa banamex barclaycard barclays bbva bnpparibas bofa bradesco capitalone cba citi citic commbank dvag hdfc hdfcbank hsbc icbc itau jcb jpmorgan kfh lacaixa ' +
		'lpl maif nab netbank pictet pnc pru prudential saxo sbi scb softbank statebank statefarm temasek tiaa ubank ubs vanguard airtel bharti hkt jio kddi kpn mtn ntt pccw reliance ril rogers sfr stc stcgroup unicom uol ' +
		'alibaba amazon android aol apple audible aws azure baidu bing booking chrome cisco dell flickr gle globo gmail gmx godaddy goog google hotmail ibm imdb intuit kindle microsoft netflix oracle ovh playstation sap sina ' +
		'skype sohu taobao tmall weibo xbox yahoo yandex youtube airbus auspost dhl fedex sncf tui ups asda bestbuy edeka homedepot hyatt ikano leclerc lego lidl marriott nike samsclub walmart williamhill zappos zara ' +
		'abb abbott abbvie accenture audi bbc bloomberg bmw bosch canon cern deloitte epson ericsson eurovision ferrari ford fujitsu hitachi honda hyundai itv jaguar jeep kia komatsu kpmg lamborghini landrover lexus lilly ' +
		'mckinsey merck mitsubishi nhk nikon nissan nokia norton panasonic pfizer philips politie pwc ricoh samsung sandvik sanofi schwarz sony suzuki tatamotors teva toshiba toyota tvs verisign volvo xerox ' +
		'abudhabi africa alsace amsterdam asia barcelona bayern bcn berlin boston brussels bzh capetown cat cologne corsica cymru dubai durban eus frl gal gent hamburg istanbul joburg koeln krd kyoto london madrid melbourne ' +
		'miami moscow nagoya nrw nyc okinawa osaka paris quebec ruhr saarland scot stockholm swiss sydney taipei tatar tirol tokyo vegas vlaanderen wales wien yokohama zuerich').split(' ')
);
/** Banks and other well-known sites in Moldova, whose ending is that of a Markdown file. */
const MOLDOVA =
	/^(?:[\w-]+\.){0,3}(?:999|bcr|comertbank|ecb|energbank|eximbank|fincombank|maib|micb|moldcell|moldtelecom|orange|otpbank|point|posta|premierenergy|procreditbank|victoriabank)\.md$/i;
/** Source code in a folder for it, as in "src/main.rs" and "lib/Parser.pm". */
const SOURCE_FOLDER = /(?:^|[\s"'`(])(?:[\w.@-]+\/){0,9}(?:src|libs?|apps?|bin|cmd|crates|docs?|examples|include|internal|packages|pkg|scripts|spec|tests?|tools)\/(?:[\w.@-]+\/){0,9}$/;
const SOURCE_FILE = /\.(?:cc|la|md|mk|ml|mm|pl|pm|ps|rs|sc|so|st|tf)$/i;
/** What can come before a country's code, as in sbi.co.in. */
const SECOND = /^(?:co|com|net|org|gov|edu|ac|nic|bank|gob|gouv|or|ne|go)$/i;
/** Codes that are also words a sentence can start with, in some language written in Latin letters, or units and the like. */
const WORDS = new Set(
	('ai al am ao ar as at au az be by co de do er es et ga il im ir is it je ke la ma me my na ne ni no nu sa se si so su to us va ve vi za ' +
		'bn cc cl cm cr cu gm gr hr id kg km kw lb mg ml mm mn mo mt nr pm pt re st th tn').split(' ')
);
/** Short forms that many people put no space after: "Dr.De Souza", "Rs.in lakhs", "Mon.to Fri", "Dhr.de Vries". */
const SHORTENED = new Set(
	('dr dra mr mrs ms mme mlle prof st ste sta sto sr sra srta jr smt shri sri er adv ud uds sig gent ill preg chiar rev exmo exma arq eng dhr mevr mw fam md mohd bpk ts ths pgs gs bs ss tp ' +
		'govt dept depto dpto univ inst col dist dir mgr pvt ltd inc co corp cia rs cr bal amt qty qtd sq ft cu vol fig ref num avl mio mrd tys mln szt kr ' +
		'etc vs feat approx incl inkl excl evtl ggf est geb opp cf usw itd atd stb bzw ca vb av avda ave bd blvd pl pza rte ctra ul al os jl jln tel tlf fax nr str rd bldg brgy trav ' +
		'hr hrs min mins sec yr yrs km kms std hod godz mon tue wed thu fri sat sun lun mer jeu ven sam dim jan feb mar apr jun jul aug sep sept oct nov dec').split(' ')
);
/** Files, apps ("com.example.app"), products ("ASP.NET") and degrees ("B.Tech.in"). */
const NO_SITE =
	/[_%+]|^com\.|^(?:asp|vb|ado|ml|system|microsoft)\.net$|^dot\.com$|^(?:[bmd]|ph)\.(?:arch|com|des|ed|eng|lib|litt?|pharm|phil|plan|sc|tech|voc)\./i;
/** Forms and credits: "Email.id", "Order.no", "Prod.by". */
const FORM =
	/^(?:(?:e-?)?mail|user|login|acc|acct|account|awb|batch|bill|bkg|booking|case|cheque|chq|cust|customer|doc|emp|file|flat|gst|house|inv|invoice|item|lic|licen[cs]e|mob|mobile|model|order|page|pan|part|pg|ph|phone|plot|pnr|po|policy|reg[dn]?|roll|room|serial|sl|ticket|tkt|token|txn)\.(?:id|no)$|^(?:arr|comp|ed|mfd|mktd|pkd|prod)\.by$/i;

/**
 * Whether people would take a word for a site. A mark on ordinary links would teach them to ignore it. `next` is what
 * follows it, and `whole` is false when a link starts or ends at its last dot, where a sentence may end.
 */
function isSite(word: string, next: string, whole: boolean): boolean {
	if (/^www\./i.test(word)) return true;
	if (NO_SITE.test(word) || FORM.test(word)) return false;
	const labels = word.split('.');
	const ending = labels.pop()!;
	const known = ending.toLowerCase();
	const second = labels.length > 1 && SECOND.test(labels.at(-1)!);
	const own = OWN.has(known);
	const country = COUNTRIES.has(known) || (second && /^(?:md|sh|py)$/.test(known)) || MOLDOVA.test(word);
	if (!labels.length || (!country && !own && !ENDINGS.has(known) && !known.startsWith('xn--'))) return false;
	const name = labels.at(second ? -2 : -1)!;
	const wordy = known === 'in' || WORDS.has(known);
	// Initials, times and formats, as in "B.Com", "A.K.De", "p.m.to" and "hh.mm". Few sites have one letter.
	if (/^.$/u.test(name) || (wordy && /^\d+$/.test(name)) || /^(\p{L})\1\.(\p{L})\2$/iu.test(word)) return /^(?:1177\.se|a\.co|g\.co|m\.me|t\.co|t\.ly|t\.me|u\.ae|x\.ai|x\.com)$/i.test(word);
	// But "Sr.No/Date" is the head of a table.
	if (next === '/' && known !== 'no') return true;
	const capital = /^\p{Lu}/u;
	if (capital.test(ending) && !second) {
		const loud = (part: string) => /\p{Lu}/u.test(part) && part === part.toUpperCase();
		const usual = /^(?:com|net|org|edu|gov|in)$/.test(known);
		// "OFFER.CLICK HERE", "Booking.ID" and "Class.VI"
		if ((!country && !own && !usual) || known === 'id' || known === 'vi') return false;
		// "today.AI can", "terms.In case" and "Terms.Google may" are new sentences. "MYBANK.DE" and "Go to MyBank.In now" aren't.
		if (loud(ending) ? !usual && !loud(name) : !whole || !capital.test(name) || own || WORDS.has(known)) return false;
	}
	const short = (label: string) => /^(?:.|\d+\p{L}{0,3})$/u.test(label) || SHORTENED.has(label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
	// After a short form or a number, most are words, units or initials, as in "Rs.in lakhs", "sq.km" and "Dr.NG". But dr.dk is a site.
	const unsure = own || (country && (wordy || ending !== known));
	return !(unsure && labels.every(short));
}

const siteOf = (host: string) => (URL.canParse(`http://${host}`) ? new URL(`http://${host}`).hostname.replace(/\.$/, '') : '');
const hostOf = (link: string) => (URL.canParse(link) ? siteOf(new URL(link).host) : '');
const mailHost = (mail: string) => mail.slice(mail.lastIndexOf('@') + 1);
/** The same site or a part of it. evilbank.example is no part of bank.example. */
const sameSite = (said: string, real: string) => {
	const site = (siteOf(said) || said.toLowerCase()).replace(/^www\./, '');
	return real === site || real.endsWith(`.${site}`) || site.endsWith(`.${real}`);
};

interface Named {
	site: string;
	/** The mail address it's part of. */
	mail?: string;
	/** Where its whole address starts and ends in the text. */
	from: number;
	to: number;
}

/** The sites a text names. `edges` are where a link in it starts and ends. */
function named(text: string, edges: readonly number[] = []): Named[] {
	const found: Named[] = [];
	let done = 0;
	for (const match of text.matchAll(WORD)) {
		const word = match[0];
		const from = match.index;
		if (from < done) continue;
		let to = from + word.length;
		const parts = word.split('@');
		// With something after its ending, it's an address.
		const rest = /^(?:\/|\?[\w-]+=|:\d)/.exec(text.slice(to, to + 60))?.[0];
		// "@shop.in" is somebody's name on a social network. But browsers read "https://@shop.in" as shop.in.
		if (text[from - 1] === '@' && parts.length === 1 && !rest && !/^www\./i.test(word) && /(?:^|[\s("'“‘:,;|·•–—/-])$/.test(text.slice(Math.max(0, from - 3), from - 1)) && !/:\/\/\S*$/.test(text.slice(Math.max(0, from - 60), from - 1))) continue;
		if (text[from - 1] === '/' && !/^[/?]/.test(rest ?? '') && SOURCE_FILE.test(word) && SOURCE_FOLDER.test(text.slice(Math.max(0, from - 200), from))) continue;
		const last = parts.length - 1;
		const dot = from + word.lastIndexOf('.');
		const whole = !edges.some((edge) => edge === dot || edge === dot + 1);
		const mail = whole && last && /\.(?:[\p{L}\p{M}]{2,}|xn--[a-z\d-]+)$/iu.test(word) ? word.toLowerCase() : undefined;
		// Mail addresses and what follows "https://" need no known ending. "www.bank.example@evil.example" names two sites.
		const sure = mail || (text.startsWith('://', from - 3) && /[.a-z\d]/i.test(word));
		const sites = parts.filter((part, i) => (i === last && sure) || isSite(part, i === last ? (text[to] ?? '') : '', whole));
		if (!sites.length) continue;
		PATH.lastIndex = to;
		if (PATH.test(text)) to = PATH.lastIndex;
		for (const site of sites) found.push({ site, mail, from, to });
		done = to;
	}
	return found;
}

/** Text that can't be decoded is taken as it's written. */
function decoded(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** Everyone a mailto: link writes to, whatever else is written around their addresses. */
function recipients(link: string): string[] {
	if (!URL.canParse(link)) return [];
	const { pathname, searchParams } = new URL(link);
	const copies = [...searchParams].filter(([key]) => /^(?:to|cc|bcc)$/i.test(key)).map(([, value]) => value);
	return [decoded(pathname), ...copies].join(' ').toLowerCase().split(/[\s<>()[\]"',;:]+/).filter((person) => person.includes('@') && siteOf(mailHost(person)));
}

/**
 * What a link was before a company's mail filter, Microsoft's, Proofpoint's or Barracuda's, sent it through its own site.
 * Mimecast and Cisco write an address in theirs too, but anyone can change that without changing where the link goes.
 */
function unfiltered(link: string): string {
	if (!URL.canParse(link)) return link;
	const { hostname, href, pathname, searchParams } = new URL(link);
	// With two of the same name, only the filter knows which one it uses.
	const only = (name: string) => {
		const values = [...searchParams].filter(([key]) => key.toLowerCase() === name);
		return values.length === 1 ? values[0]![1] : '';
	};
	let inner: string | undefined;
	if (/^[\w-]+\.safelinks\.protection\.outlook\.com$/.test(hostname)) inner = only('url');
	if (hostname === 'linkprotect.cudasvc.com' && pathname === '/url') inner = only('a');
	// Without a "*" in the name of the site, which stands for a letter that is written elsewhere.
	if (hostname === 'urldefense.com') inner = /^https?:\/\/[^/]+\/v3\/__(https?:\/+[^/?#*]+?)(?:[/?#].*)?__;/i.exec(href)?.[1];
	if (hostname === 'urldefense.proofpoint.com' && pathname === '/v2/url') inner = decoded(only('u').replaceAll('-', '%').replaceAll('_', '/'));
	return inner && /^https?:/i.test(inner) && hostOf(inner) ? inner : link;
}

/**
 * Where a link really goes, when its words name another place: "bank.example" that opens evil.example. `before` and
 * `after` are what touches it, for an address that is only partly a link. `pictures` is what those in it are called.
 */
export function elsewhere(link: string, text: string, before = '', after = '', pictures = ''): string | undefined {
	const [start = '', own = '', end = '', names = ''] = [before, text, after, ` ${pictures}`].map((part) => part.replaceAll(EDGE, '')).join(EDGE)
		.replace(UNSEEN, '').replace(GAP, '').normalize('NFKC')
		.replace(LOOKALIKE, (letters) => Array.from(letters, (letter) => LATIN[LOOKS.indexOf(letter)]).join('')).replace(LIKE_DOT, '.').split(EDGE);
	const touching = (before: string) => {
		const [from, to] = [before.length, before.length + own.length];
		return named(before + own + end, [from, to]).filter((name) => name.from < to && name.to > from);
	};
	// A space is often missing before a link, so what is there counts only if the link names nothing without it.
	let said = [...named(own), ...named(names), ...(end ? touching('') : [])];
	if (!said.length && start) said = touching(start);
	const sites = [...new Set(said.map(({ site }) => site))];
	const strange = (host: string) => sites.some((site) => !sameSite(site, host));
	if (/^tel:/i.test(link)) {
		// After the number come its extension and what is dialled after a pause.
		const number = decoded(address(link)).split(/[;,pw]/i).find((part) => /\d/.test(part)) ?? '';
		const [shown, real] = [own + names, number].map((part) => part.replace(/\D/g, '')) as [string, string];
		const other = shown.length > 6 && real.length > 6 && !shown.includes(real.slice(-7));
		return other || sites.length ? number.replace(/[^\d+]/g, '').slice(0, 20) || undefined : undefined;
	}
	if (/^mailto:/i.test(link)) {
		const mails = new Set(said.flatMap(({ mail }) => mail ?? []));
		const people = recipients(link);
		if (!mails.size) return [...new Set(people.map((person) => siteOf(mailHost(person))))].find(strange);
		const other = people.find((person) => !mails.has(person));
		// The part before the @ can say anything, so it's shown only when the rest is as expected.
		const expected = other && [...mails].some((mail) => mailHost(mail) === mailHost(other));
		return other && (expected ? other.replace(/[^\p{L}\p{N}.@_+-]/gu, '').slice(-100) : siteOf(mailHost(other)));
	}
	// A message that went through two companies can have one filter's link inside the other's.
	const [outer, real] = [link, unfiltered(unfiltered(link))].map(hostOf) as [string, string];
	// The text can be the filter's address too.
	return real && sites.some((site) => siteOf(site) !== outer && !sameSite(site, real)) ? real : undefined;
}

/** An address without what doesn't change where it goes. */
const plain = (text: string) => text.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '').replace(/^[^/?#]+/, (host) => host.toLowerCase());

/** Where a link goes, after its text, unless that is the same address and nothing else. */
export function spanText(spans: readonly Span[]): string {
	let out = '';
	spans.forEach((span, i) => {
		out += span.text;
		if (!span.link || spans[i + 1]?.link === span.link) return;
		let shown = '';
		for (let j = i; j >= 0 && spans[j]!.link === span.link; j--) shown = spans[j]!.text + shown;
		const target = address(span.link);
		if (plain(shown) !== plain(target)) out += ` (${target})`;
	});
	return out;
}

export function blocksToText(blocks: readonly EmailBlock[]): string {
	return blocks.map((block) => {
		switch (block.kind) {
			case 'heading': case 'paragraph': return spanText(block.spans);
			case 'quote': return spanText(block.spans).split('\n').map((line) => `> ${line}`).join('\n');
			case 'list': return block.items.map(({ mark, spans }) => `${mark} ${spanText(spans).replace(/\n/g, '\n  ')}`).join('\n');
			case 'table': return block.rows.map((row) => row.join(' | ')).join('\n');
			case 'code': return block.text;
			case 'rule': return '----';
			default: return '';
		}
	}).filter(Boolean).join('\n\n');
}

/** Plain text keeps its lines. A blank line starts a new paragraph. */
export function blocksFromText(text: string): EmailBlock[] {
	return text.split(/\r\n?|\n/).map((line) => line.trimEnd()).join('\n').split(/\n{2,}/).filter((part) => part.trim())
		.map((part) => ({ kind: 'paragraph', spans: [{ text: part.replace(/^\n|\n$/g, '') }] }));
}

/** What a PDF copy says: the HTML as the page shows it. With nothing but pictures in it, the plain text says more. */
export function emailBlocks(text: string, clean = ''): EmailBlock[] {
	const root = parse(clean);
	return [...blocksOf(root), ...(worded(root) ? [] : blocksFromText(text))];
}

export const personText = ({ name, address }: Person) => (name && address ? `${name} <${address}>` : name || address);
/** Who gets a reply, apart from those the message is from. */
export function otherReplies({ from, replyTo }: Pick<EmailMessage, 'from' | 'replyTo'>): Person[] {
	const authors = new Set(from.map(({ address }) => address.toLowerCase()));
	return replyTo.filter(({ address }) => address && !authors.has(address.toLowerCase()));
}
export const missingText = ({ name, address }: EmailMessage['missing'][number]) => (address ? `${name} (${address})` : name);

/** The moment it was sent, in this device's time zone, or the header as it was. */
export function sentText(date: string, timeZone?: string): string {
	const time = Date.parse(date);
	if (Number.isNaN(time)) return date;
	return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone }).format(time);
}

export function detailRows(message: EmailMessage, timeZone?: string): [string, string][] {
	const list = (people: Person[]) => people.map(personText).join(', ');
	const files = (inline: boolean) => message.attachments.filter((file) => file.inline === inline).map((file) => file.name);
	return ([
		['From', list(message.from)], ['Sent by', list(message.sender)], ['Reply-To', list(message.replyTo)],
		['To', list(message.to)], ['Cc', list(message.cc)], ['Bcc', list(message.bcc)],
		['Date', message.date && sentText(message.date, timeZone)], ['Subject', message.subject], ['Attachments', files(false).join(', ')],
		['Not included', [...files(true), ...message.missing.map(missingText)].join(', ')]
	] satisfies [string, string][]).filter(([, value]) => value);
}

/** A .txt copy. Plain text stays exactly as it is, and stands in for HTML that has only pictures. */
export function emailText(message: EmailMessage, clean = '', timeZone?: string): string {
	const head = detailRows(message, timeZone).map(([name, value]) => `${name}: ${value.replace(/\s+/g, ' ')}`).join('\n');
	const root = parse(clean);
	const body = [blocksToText(blocksOf(root)), worded(root) ? '' : message.text.replace(/\r\n?/g, '\n').trimEnd()].filter(Boolean).join('\n\n');
	return `${head}\n\n${body}\n`;
}
