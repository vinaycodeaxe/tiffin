/**
 * What macros do, in plain words: when they run by themselves, what they can do, the texts they hide, and what harmful ones
 * have in common. It's read from the code. Nothing ever runs, and a real macro can have any of this, too.
 */
import { uiLabel, type UiMessage } from '@tiffin/core';
import { Addresses, type Host } from '../addresses';
import { UNSEEN } from '../unseen';
import { textsOf, type Token } from './code';
import type { Office } from './open';

/** Where something is: the number of its module, and the line in it. */
export interface Place {
	module: number;
	line: number;
	/** The line itself. */
	code: string;
}
export interface Ability {
	id: string;
	text: string;
	places: Place[];
}
export interface Start {
	id: string;
	text: string;
	/** What Office looks for. Without a place, it isn't in the code. */
	names: { name: string; place?: Place }[];
	/** What it can do from there, also through other macros that it calls. */
	can: string[];
}
export interface Sign {
	id: 'acts' | 'differs' | 'hidden' | 'sheet' | 'built-in' | 'template' | 'dde' | 'object' | 'program' | 'file' | 'lost' | 'editor' | 'unseen';
	text: UiMessage;
}
export interface Meaning {
	starts: Start[];
	can: Ability[];
	/** Texts that were cut up or encoded, put together. */
	hidden: (Place & { text: string })[];
	/** Texts of modules whose compiled copy says something else. */
	copies: { module: string; texts: string[] }[];
	hosts: Host[];
	signs: Sign[];
}

/*
 * Antivirus programs look for these names in files, and would take this one for a harmful macro. So they're written with ~
 * for nothing, a space for any sign, and only become patterns when they're needed.
 */
const pattern = (list: string, around: (own: string) => string) => new RegExp(around(list.replaceAll('~', '').replaceAll(',', '|').replaceAll(' ', '.')), 'i');
const name = (list: string) => pattern(list, (own) => `^(?:${own})$`);
const inside = (list: string) => pattern(list, (own) => `(?<![a-z])(?:${own})(?![a-z])`);

type Row = [id: string, text: string, words: string, texts: string, formulas: string, weak?: string];
/** Commands in the code, texts that it uses, and commands of Excel 4. The last ones only count together with others. */
const ROWS: Row[] = [
	['start', uiLabel('Start other programs'), 'sh~ellexec~ute(ex)?[aw]?,win~exec,create~process[aw]?,(i?wsh|i?shell~dispatch)\\d?,(i?wsh)~sh~ell\\d?,mac~script,apple~script~task',
		'w~script sh~ell,sh~ell appli~cation,win~32 pro~cess,win~mgmts,power~sh~ell,pw~sh,c~md  [ck],c~md exe,ms~hta,run~dll~32,reg~svr~32,[wc]~script( exe| \\/),cert~util,bits~admin,sch~tasks,ms~iexec,w~mic,schedule service,13709620-c279-11ce-a49e-444553540000,c08afd90-f2a1-11d1-8455-00a0c91f3880,72c24dd5-d70a-438b-8a42-98424b88afb8',
		'ex~ec', 'run,ex~ec,create'],
	['fetch', uiLabel('Fetch something from the internet'), 'url~download~to(cache)?file[aw]?,internet~open~url[aw]?,internet~read~file,win~http(open|send|receive|read)\\w+,(server)?xml~http\\d*,win~http~request,follow~hyperlink',
		'(ms|ws)?xml\\d? (server)?xml~http,micro~soft xml~http,win~http win~http~request,internet~explorer appli~cation,url~download~to(cache)?file[aw]?,internet~open~url[aw]?,url~mon,win~inet,win~http,down~load(file|string|data),invoke-web~request,net web~client,start-bits~transfer,curl,wget,url;https?',
		'web~service', 'send,navigate2?,response(body|text|stream)'],
	['files', uiLabel('Read, change or delete files on the computer'), '(create|open)text~file,(delete|copy|move)(file|folder)(ex)?[aw]?,save~to~file,save~as\\d?,save~copy~as,write~file,create~file[aw]?,file~system~object',
		'scripting file~system~object,adodb stream', 'f~open,f~write(ln)?,f~read(ln)?,file delete,save as,(create|delete) directory'],
	['memory', uiLabel('Put machine code into memory and run it'), '(nt|zw)?(virtual~alloc(ex)?|virtual~protect(ex)?|allocate~virtual~memory|write~virtual~memory|write~process~memory),create(remote)?thread(ex)?,queue~user~apc,heap~create,resume~thread,set~thread~context',
		'(nt|zw)?(virtual~alloc(ex)?|virtual~protect(ex)?|allocate~virtual~memory|write~virtual~memory|write~process~memory),create(remote)?thread(ex)?,queue~user~apc,heap~create,resume~thread,set~thread~context', '', 'rtl~move~memory,copy~memory,call~window~proc[aw]?,enum\\w+,load~library(ex)?[aw]?,get~proc~address'],
	['code', uiLabel('Run text as code, which can’t be seen here'), 'execute~excel~4~macro,execute~global,script~control', 'msscript~control script~control,javascript:,vbscript:', 'form~ula,form~ula (fill|array),set value'],
	['macros', uiLabel('Change macros or Office’s own protection'), 'vb~project,vb~components?,code~module,add~from~(string|file),automation~security',
		'access~vbom,vba~warnings,disable(internet~files|attach\\w+|unsafe~locations)inpv,block~content~execution\\w*', 'vba insert file'],
	['registry', uiLabel('Read or change settings in the Windows registry'), 'reg(read|write|delete),reg(create|open|set|query|delete)(key|value)(ex)?[aw]?,(save|get|delete)setting', 'hk~ey_\\w+,hk(cu|lm|cr)\\\\\\w*,std~reg~prov', ''],
	['mail', uiLabel('Send mail or look into your mailbox'), 'send~mail,mail~envelope,routing~slip', 'out~look appli~cation,cdo message,mapi', 'send mail', 'send,create~item'],
	['who', uiLabel('Read your name, the computer’s name or its folders'), 'environ,get(user|computer)name(ex)?[aw]?', 'w~script net~work', 'get workspace', 'user~name'],
	['keys', uiLabel('Press keys for you, or read what you type'), 'send~keys,key~bd_event,send~input,get(async)?key~state,get~keyboard~state,set~windows~hook(ex)?[aw]?', '', 'send keys'],
	['later', uiLabel('Start again later by itself'), 'on~time', '', 'on time'],
	['hide', uiLabel('Hide sheets or Office’s own window'), 'xl(sheet)?very~hidden', '', 'hide,workbook hide'],
	['system', uiLabel('Call functions of Windows'), 'declare', '', 'call,register(  id)?'],
	['watched', uiLabel('Check whether somebody is examining it'), 'is~debugger~present,recent~files', 'vm~ware,virtual~box,vbox~service,sbie~dll,wire~shark,proc~mon', '']
];

/** Names that Office runs by itself. */
const STARTS: [id: string, text: string, names: string][] = [
	['open', uiLabel('The file is opened'), 'auto_?(op~en|ex~ec|activate),doc~ument_open,work~book_(open|activate|window~activate|addin~install),(\\w+_)?(document|workbook|presentation)open,(\\w+_)?(window|workbook|presentation)activate'],
	['new', uiLabel('A new file is made from it'), 'auto_?new,doc~ument_new,(\\w+_)?new(document|workbook|presentation)'],
	['close', uiLabel('The file is closed'), 'auto_?(close|exit|deactivate),doc~ument_(before)?close,work~book_(before~close|deactivate|window~deactivate),(\\w+_)?(document|workbook|presentation)(before)?close'],
	['save', uiLabel('It’s saved or printed'), 'work~book_(before~save|after~save|before~print),(\\w+_)?(document|workbook|presentation)before(save|print)'],
	['change', uiLabel('Something in it is changed or selected'), 'work~sheet_\\w+,chart_\\w+,work~book_(sheet\\w+|new~sheet|pivot\\w+),(\\w+_)?(sheet(activate|calculate|change|selection~change)|window~selection~change),doc~ument_(content~control\\w+|sync|building\\w+)'],
	['show', uiLabel('The slide show runs'), 'on~slide~show\\w+,(\\w+_)?slide~show(begin|next\\w+|end|on\\w+)'],
	['command', uiLabel('You use a command of Word, such as Save'), 'file(open|save|saveas|saveall|close|closeall|exit|print|printdefault|new|newdefault|templates),tools(macro|customize|options|recordmacro\\w*),view(vbcode|code),edit(copy|paste|cut|find|replace),insert(file|picture)'],
	['control', uiLabel('A control in it is shown, or the mouse moves over it'), '\\w+_(paint(ed|ing)|layout|(got|lost)focus|mouse(move|hover|enter|leave)|resize|before(navigate2|script~execute)|document~complete|download(begin|complete)|file~download|navigate(complete2|error)|(progress|property|status~text|title)change|set~secure~lock~icon|on~connecting)']
];

interface Patterns { abilities: { row: Row; words: RegExp; texts: RegExp | null; formulas: RegExp | null; weak: RegExp | null }[]; starts: RegExp[] }
let compiled: Patterns | undefined;
const patterns = (): Patterns => (compiled ??= {
	abilities: ROWS.map((row) => ({ row, words: name(row[2]), texts: row[3] ? inside(row[3]) : null, formulas: row[4] ? name(row[4]) : null, weak: row[5] ? name(row[5]) : null })),
	starts: STARTS.map(([, , names]) => name(names))
});

/** The same few words come again and again, so each is only looked up once. */
function once<T>(look: (word: string) => T): (word: string) => T {
	const known = new Map<string, T>();
	return (word) => {
		let value = known.get(word);
		if (value === undefined) known.set(word, (value = look(word)));
		return value;
	};
}
/** What belongs to the file itself. Opening another workbook isn't fetching, unless its address says so. */
const OWN = /^(?:application|workbooks?|documents?|presentations?|activeworkbook|activedocument|thisworkbook)$/;
/** Commands that take an address and get what's there. */
const TAKES = /^(?:open\w*|add(?:2|in|picture2?|oleobject|mediaobject\w*)?|insert\w*|attachedtemplate|loadpicture|connection|import\w*)$/;
/** Names of events, which only count in the module of the file or sheet they belong to. */
const EVENT = /^(?:document|workbook|worksheet|chart)_/;

const DECLARES = new Set(['sub', 'function', 'get', 'let', 'set', 'property', 'event', 'dim', 'redim', 'const', 'type', 'enum']);
const isSign = (token: Token | undefined, value: string) => token?.kind === 'sign' && token.value === value;
const isWord = (token: Token | undefined, value: string) => token?.kind === 'word' && token.value === value;

/** Commands that are ordinary words, so what stands around them counts. */
function commandsIn(tokens: readonly Token[]): string[] {
	const out: string[] = [];
	const first = tokens[0]!;
	const follows = (value: string) => tokens.some((token) => isWord(token, value));
	if (first.kind === 'word' && tokens[1] && !isSign(tokens[1], '=') && !isSign(tokens[1], '.') && !isWord(tokens[1], 'as')) {
		if (/^(?:kill|filecopy|rmdir|mkdir)$/.test(first.value)) out.push('files');
		else if (first.value === 'open' && follows('for')) out.push('files');
		else if (first.value === 'name' && follows('as')) out.push('files');
	}
	if (/^(?:dim|static|sub|function|property)$/.test(first.value)) return out;
	for (const [i, token] of tokens.entries()) {
		if (token.kind !== 'word') continue;
		const [before, object, after] = [tokens[i - 1], tokens[i - 2], tokens[i + 1]];
		const member = isSign(before, '.');
		// Shell "program", Shell(program) and VBA.Shell …, but not a variable of that name.
		if (token.value === 'shell' && (!member || isWord(object, 'vba') || isWord(object, 'interaction')) && !isWord(before, 'sub') && !isWord(before, 'function') && !isWord(before, 'as') && after && (after.kind === 'text' || isSign(after, '(') || (after.kind === 'word' && after.value !== 'as'))) out.push('start');
		if (token.value === 'visible' && member && isWord(object, 'application') && isSign(after, '=') && isWord(tokens[i + 2], 'false')) out.push('hide');
	}
	return out;
}

const PRINTABLE = /^[\t\r\n\x20-\x7e\xa0-\xff]+$/;
const MAX_DECODED = 200;
/** Texts in Base64 or as numbers in hex. A word that only looks like it gives noise instead of letters. */
export function decoded(text: string): string[] {
	const out: string[] = [];
	for (const [piece] of text.matchAll(/[A-Za-z\d+/]{16,}={0,2}/g)) {
		if (out.length >= MAX_DECODED) break;
		let inner = '';
		if (/^(?:[\da-f]{2})+$/i.test(piece) && /[a-f]/i.test(piece)) inner = piece.replace(/../g, (two) => String.fromCharCode(parseInt(two, 16)));
		else {
			const own = piece.replace(/=+$/, '');
			if (own.length % 4 === 1) continue;
			inner = atob(own);
		}
		// Windows writes two bytes for a letter.
		if (/^(?:[^\0]\0){6,}/.test(inner)) inner = inner.replaceAll('\0', '');
		if (inner.length >= 10 && PRINTABLE.test(inner) && /[a-z]{3}/i.test(inner)) out.push(inner);
	}
	return out;
}

/** One Sub or Function. */
interface Procedure {
	module: number;
	from: number;
	to: number;
	/** Every word in it. Those that are names of others are calls, or close enough. */
	words: Set<string>;
	can: Set<number>;
}

/** More than anybody reads. */
const MAX_PLACES = 300;
const MAX_HIDDEN = 1000;
const LONGEST = 2000;
/** Different words that are looked for in all of the code. */
const MAX_ASKED = 5000;

export function meaningOf({ program, modules, auto, links, differs, searched, lockedWith, sealed, unread, cut }: Office): Meaning {
	/** Something came after a limit, and could be anything. */
	let isCut = cut;
	const { abilities, starts } = patterns();
	const lines = modules.map(({ code }) => code.split('\n'));
	const strongIn = once((word) => abilities.flatMap(({ words }, i) => (words.test(word) ? [i] : [])));
	const weakIn = once((word) => abilities.flatMap(({ weak }, i) => (weak?.test(word) ? [i] : [])));
	const formulaIn = once((word) => abilities.flatMap(({ formulas }, i) => (formulas?.test(word) ? [i] : [])));
	const startIn = once((word) => starts.findIndex((own) => own.test(word)));
	/** Whether a text stands in the code in one piece. */
	const whole = modules.map(({ code }) => code.toLowerCase());
	let asked = 0;
	const stands = once((text) => {
		if (++asked <= MAX_ASKED) return whole.some((code) => code.includes(text));
		isCut = true;
		return true;
	});
	const place = (module: number, line: number): Place => ({ module, line, code: (lines[module]?.[line - 1] ?? '').trim().slice(0, 300) });
	const found = abilities.map(() => ({ places: new Map<string, Place>(), weak: [] as Place[] }));
	const began = STARTS.map(() => ({ names: [] as Start['names'], known: new Set<string>(), first: new Set<Procedure>() }));
	/** Office runs this by itself. All of them count, and only the first ones are shown. */
	const runsItself = (n: number, name: string, where: Place | undefined) => {
		const { names, known, first } = began[n]!;
		const procedure = where && at(where.module, where.line);
		if (procedure) first.add(procedure);
		const key = `${name.toLowerCase()} ${where?.module}`;
		if (known.has(key)) return;
		known.add(key);
		if (names.length < MAX_PLACES) names.push({ name, place: where });
	};
	const procedures: Procedure[][] = modules.map(() => []);
	const named = new Map<string, Procedure[]>();
	/** What a line belongs to. They're in order, so half of them go with each step. */
	const at = (module: number, line: number): Procedure | undefined => {
		const own = procedures[module]!;
		let [low, high] = [0, own.length];
		while (low < high) {
			const middle = (low + high) >> 1;
			if (own[middle]!.from <= line) low = middle + 1;
			else high = middle;
		}
		const last = own[low - 1];
		return last && last.to >= line ? last : undefined;
	};
	const begin = (name: string, module: number, from: number, to: number) => {
		const own: Procedure = { module, from, to, words: new Set(), can: new Set() };
		procedures[module]!.push(own);
		const others = named.get(name);
		if (others) others.push(own);
		else named.set(name, [own]);
		return own;
	};
	const add = (ability: number, module: number, line: number) => {
		const { places } = found[ability]!;
		if (places.size < MAX_PLACES) places.set(`${module} ${line}`, place(module, line));
		at(module, line)?.can.add(ability);
	};
	// A macro sheet is one long procedure.
	for (const [i, { kind, name: own }] of modules.entries()) if (kind === 'sheet') begin(own.toLowerCase(), i, 1, Infinity);
	const byId = new Map(ROWS.map(([id], i) => [id, i]));
	const addresses = new Addresses();
	const hidden: Meaning['hidden'] = [];
	const shown = new Set<string>();
	const taking = new Set<string>();
	let telling = false;
	const show = (module: number, line: number, text: string) => {
		// Less than a word says nothing.
		if (hidden.length >= MAX_HIDDEN || shown.has(text) || !/\p{L}{3}/u.test(text)) return;
		shown.add(text);
		hidden.push({ ...place(module, line), text: text.slice(0, LONGEST) });
	};

	const useText = (module: number, line: number, text: string, secret: boolean) => {
		const own = text;
		/** What's telling is put together from pieces, even if no word was cut in two. */
		const note = (match: string) => {
			if (!secret && stands(match.toLowerCase())) return;
			telling = true;
			show(module, line, text);
		};
		for (const [i, { texts }] of abilities.entries()) {
			const match = texts?.exec(own)?.[0];
			if (!match) continue;
			add(i, module, line);
			note(match);
		}
		for (const [address] of own.matchAll(/(?:https?|ftps?):\/\/[^\s"'<>|\ufffc]{4,300}/gi)) {
			const clean = address.replace(/[.,;:)\]]+$/, '');
			const scheme = clean.slice(0, clean.indexOf('/') + 2);
			addresses.add(clean, secret || !stands(scheme.toLowerCase()));
			note(scheme);
			if (taking.has(`${module} ${line}`)) add(byId.get('fetch')!, module, line);
		}
		addresses.text(own.trim());
	};

	const sources = modules.map(({ code, kind }) => ({ code: kind === 'texts' ? '' : code, formula: kind === 'sheet' }));
	const texts = textsOf(sources, (module, tokens) => {
		const { kind, code } = modules[module]!;
		const line = tokens[0]!.line;
		if (kind === 'sheet') {
			for (const [i, token] of tokens.entries()) if (token.kind === 'word' && isSign(tokens[i + 1], '(')) for (const n of formulaIn(token.value)) add(n, module, line);
			return;
		}
		// What the editor of Office doesn't show, such as a description.
		if (isWord(tokens[0], 'attribute')) return;
		const outside = tokens.some((token) => isWord(token, 'declare'));
		let own = procedures[module]!.at(-1);
		const start = outside || isWord(tokens[0], 'end') || isWord(tokens[0], 'exit') ? -1 : tokens.findIndex((token, i) => token.kind === 'word' && /^(?:sub|function|property)$/.test(token.value) && tokens[i + 1]?.kind === 'word');
		if (start >= 0) {
			if (own && own.to === Infinity) own.to = line - 1;
			const after = tokens[start + 1]!;
			own = begin((/^(?:get|let|set)$/.test(after.value) && tokens[start + 2]?.kind === 'word' ? tokens[start + 2]! : after).value, module, line, Infinity);
		} else if (own && own.to === Infinity && isWord(tokens[0], 'end') && /^(?:sub|function|property)$/.test(tokens[1]?.value ?? '')) own.to = line;
		if (own && own.to < line) own = undefined;
		for (const id of commandsIn(tokens)) add(byId.get(id)!, module, line);
		for (const [i, token] of tokens.entries()) {
			if (token.kind !== 'word') continue;
			const before = tokens[i - 1];
			if (before?.kind === 'word' && DECLARES.has(before.value) && !outside) {
				// Sub Name() and Function Name(), which Office may run by itself.
				if (!/^(?:sub|function)$/.test(before.value) || isWord(tokens[i - 2], 'end') || isWord(tokens[i - 2], 'exit')) continue;
				// In Word, a module can have the name instead, and the macro in it is called Main.
				const isMain = program === 'word' && token.value === 'main';
				const n = startIn(isMain ? modules[module]!.name.toLowerCase() : token.value);
				const id = STARTS[n]?.[0];
				if (!id || (id === 'command' && program !== 'word') || ((id === 'control' || EVENT.test(token.value)) && kind !== 'class' && !searched)) continue;
				runsItself(n, (isMain ? `${modules[module]!.name}.` : '') + code.slice(token.from, token.to), place(module, line));
				continue;
			}
			own?.words.add(token.value);
			const member = isSign(before, '.');
			if (TAKES.test(token.value)) taking.add(`${module} ${line}`);
			for (const n of strongIn(token.value)) add(n, module, line);
			// .Run "program", but not .Run on its own, which many people call their own commands.
			const after = tokens[i + 1];
			const given = after && (after.kind !== 'sign' || after.value === '(');
			if ((outside || member) && !OWN.test(tokens[i - 2]?.value ?? '')) for (const n of weakIn(token.value)) if ((given || ROWS[n]![0] !== 'start') && found[n]!.weak.length < MAX_PLACES) found[n]!.weak.push(place(module, line));
		}
	}, () => (isCut = true));
	for (const [module, { kind, code }] of modules.entries()) if (kind === 'texts') texts[module] = code.split('\n').map((text, i) => ({ text, line: i + 1, hidden: false }));
	for (const [module, list] of texts.entries())
		for (const { text, line, hidden: secret } of list) {
			useText(module, line, text, secret);
			if (secret) show(module, line, text);
			// Application.Run "Name"
			if (text.length < 200) at(module, line)?.words.add(text.toLowerCase().replace(/^.*[.!]/, ''));
			let inner = [text];
			for (let depth = 0; depth < 3 && inner.length; depth++) {
				inner = inner.flatMap(decoded);
				if (inner.length >= MAX_DECODED) isCut = true;
				for (const own of inner) {
					useText(module, line, own, true);
					show(module, line, own);
				}
			}
		}
	// Names outside the code: a macro sheet's cell, or a ribbon's own macro.
	for (const { when, name: own, place: cell } of auto) {
		let where: Place | undefined;
		if (cell) {
			const [, sheet = '', address = ''] = /^(.+)!\$?([A-Z]+\$?\d+)/.exec(cell) ?? [];
			const module = modules.findIndex(({ kind, name: other }) => kind === 'sheet' && other.toLowerCase() === sheet.replace(/^'|'$/g, '').replaceAll("''", "'").toLowerCase());
			if (module >= 0) {
				const line = Math.max(1, lines[module]!.findIndex((text) => text.startsWith(`${address.replace('$', '')}: `)) + 1);
				where = { ...place(module, line), code: `${own} → ${place(module, line).code}` };
			}
		} else {
			const procedure = named.get(own.toLowerCase().replace(/^.*[.!]/, ''))?.[0];
			where = procedure && place(procedure.module, procedure.from);
		}
		runsItself(STARTS.findIndex(([id]) => id === (when === 'over' ? 'control' : when)), cell ? `${own} (${cell})` : own, where);
	}

	// Showing a form or making an object runs its first macro.
	for (const event of ['userform_initialize', 'userform_activate', 'class_initialize', 'class_terminate'])
		for (const own of named.get(event) ?? []) {
			const { name: module, kind } = modules[own.module]!;
			if (kind !== 'form' && kind !== 'class') continue;
			const others = named.get(module.toLowerCase());
			if (others) others.push(own);
			else named.set(module.toLowerCase(), [own]);
		}
	/** Everything that can happen from there, going from macro to macro. */
	const reach = (first: ReadonlySet<Procedure>): string[] => {
		const seen = new Set(first);
		const own = new Set<number>();
		const followed = new Set<string>();
		for (const procedure of seen) {
			for (const ability of procedure.can) own.add(ability);
			for (const word of procedure.words) {
				if (followed.has(word)) continue;
				followed.add(word);
				for (const next of named.get(word) ?? []) seen.add(next);
			}
		}
		return ROWS.flatMap(([, text], i) => (own.has(i) ? [text] : []));
	};

	const can = ROWS.flatMap(([id, text], i): Ability[] => {
		const { places, weak } = found[i]!;
		if (!places.size) return [];
		const order = (a: Place, b: Place) => a.module - b.module || a.line - b.line;
		// The telling ones first.
		return [{ id, text, places: [...[...places.values()].sort(order), ...weak.filter(({ module, line }) => !places.has(`${module} ${line}`)).sort(order)].slice(0, MAX_PLACES) }];
	});
	const ran = STARTS.flatMap(([id, text], i): Start[] => {
		const { names, first } = began[i]!;
		return names.length ? [{ id, text, names, can: reach(first) }] : [];
	});
	// VBA can keep a text from before a change. Many of them, more lines than the code has, or the name of a program are no leftover.
	const copies = differs.filter(({ texts: own, of, more }) => more || (own.length > 1 && own.length * 2 > of) || own.some((text) => /^(?:https?|ftp):\/\//i.test(text) || abilities.some(({ texts: needles }) => needles?.test(text))));
	const signs: Sign[] = [];
	const sign = (when: unknown, id: Sign['id'], text: () => UiMessage) => {
		if (when) signs.push({ id, text: text() });
	};
	const risky = ['start', 'fetch', 'memory'].map((id) => ROWS[byId.get(id)!]![1]);
	sign(ran.some((start) => start.can.some((text) => risky.includes(text))), 'acts', () => uiLabel('It runs by itself, and then it can start programs or fetch something from the internet. Most harmful macros work like this.'));
	sign(copies.length, 'differs', () => uiLabel('Its code was changed afterwards. Office may run an older, compiled copy that says something else.'));
	sign(telling, 'hidden', () => uiLabel('It cuts up or encodes the names of programs or addresses, so that nobody finds them by searching.'));
	sign(modules.some(({ kind, hidden: state }) => kind === 'sheet' && state), 'sheet', () => uiLabel('It has old Excel 4 macros on a hidden sheet.'));
	sign(lockedWith === 'excel', 'built-in', () => uiLabel('It’s locked with a password that Excel knows, so it opens without asking, but virus scanners may not see inside.'));
	sign(links.some(({ id }) => id === 'template'), 'template', () => uiLabel('It gets its template from another computer. The template can bring macros, even if this file has none.'));
	sign(links.some(({ id }) => id === 'dde'), 'dde', () => uiLabel('It asks another program for data (DDE). That can start programs without any macro.'));
	sign(links.some(({ id }) => id === 'object'), 'object', () => uiLabel('It loads something from another computer when it’s opened. Harmful content can come in that way.'));
	sign(links.some(({ id }) => id === 'program'), 'program', () => uiLabel('It starts a program when somebody clicks something in it, or only moves the mouse over it.'));
	sign(links.some(({ id, runs }) => id === 'file' && runs), 'file', () => uiLabel('A file inside it can run a program or a macro when somebody double-clicks it.'));
	sign(searched, 'lost', () => uiLabel('The list of its macros is damaged or was removed, so Office may not show them all.'));
	sign(isCut || sealed || unread.length, 'unseen', () => UNSEEN);
	sign(ran.some(({ id, names }) => id === 'command' && names.some(({ name: own }) => /macro|code/i.test(own))), 'editor', () => uiLabel('It replaces the command that shows macros in Word.'));
	return { starts: ran, can, hidden, copies: copies.map(({ module, texts: own }) => ({ module, texts: own })), hosts: addresses.list(), signs };
}
