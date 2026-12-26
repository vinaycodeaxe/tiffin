/** Finds what stays in Word, Excel and PowerPoint documents: notes, hidden sheets, links and more. */
import { PATH, Remains, shownPath } from './remains';
import { xmlText } from './xml';

// These find whole tags and nothing else, so a small file made for it can't keep them busy for long.
const tagsOf = (xml: string, names: string): string[] => xml.match(new RegExp(`<(?:\\w+:)?(?:${names})(?=[\\s/>])[^<>]*>`, 'g')) ?? [];
const valueOf = (tag: string, name: string): string => xmlText(new RegExp(`\\s(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
const isOn = (tag: string, name: string) => /^(?:1|true|on)$/.test(valueOf(tag, name));
/** Word's mark for hidden text. It can also say that this text isn't. */
const isVanish = (tag: string) => !/\sw:val=/.test(tag) || isOn(tag, 'val');

const MEDIA_FILE = /\.(?:jpe?g|jfif|png|gif|webp|hei[cf]|tiff?|bmp|svg|[ew]mf|mp[34]|m4[av]|mov|avi|wmv|wav|3gp|mkv|webm|pdf|docx?|xlsx?|pptx?)$/i;
/** Names that programs give, such as image1.png. */
const PLAIN_NAME = /^(?:image|picture|media|video|audio|graphic)?[\s_-]*\d*\.\w+$/i;
/** Tags whose paths are listed under a name of their own, or go. */
const KNOWN = /^<(?:\w+:)?(?:cNvPr|docPr|absPath|connectString|query|udl|dataMashup)\b/i;
const DATE = /\s(?:\w+:)?(?:dt|dT|created|dateUtc|dateTime|timeString|time)="(\d{4}-\d\d-\d\d)/g;
const DATED = /^(?:ppt\/(?:comments|changesinfos|ink)\/|ppt\/revisioninfo\d*\.xml|xl\/(?:threadedcomments|revisions|documenttasks|ink)\/|word\/)/;
/** What someone was asked to do with an @mention in a comment. */
const TASKS = /\/documenttasks\/|\/tasks\d*\.xml$/;
/** Within “S::priya@example.com::1f…” */
const mailIn = (id: string) => /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+/.exec(id)?.[0] ?? '';
/** To websites, mail and places within the document. People see these. */
const OPEN_LINK = /^(?!file:)[a-z][\w+.-]+:|^#/i;

/** Programs put them in either of two places. */
export const XL_COMMENTS = /^xl\/(?:comments\/)?comments?\d*\.xml$/i;

/** Excel has a hidden stand-in for each button, tick box and embedded object, and Apache POI for each comment. The real one is visible. */
const isStandIn = (xml: string, tag: string, at: number) => tag.includes('"_xssf_cell_comment"') || (!tag.endsWith('/>') && xml.slice(at, at + 2000).split(/<\/\w+:(?:cNvPr|docPr)>/, 1)[0]!.includes('compatExt'));

/** The number of a column: 28 for AB. */
const columnNumber = (letters: string) => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);

/** Goes through a document part by part. */
export class OfficeRemains extends Remains {
	/** Styles in Word that hide their text, and all that are in use. */
	private readonly hidingStyles = new Set<string>();
	private readonly usedStyles = new Set<string>();
	private readonly hiddenSlides: string[] = [];
	/** Slides by the names that the presentation has for them, and these in order. */
	private readonly slides = new Map<string, string>();
	private order: string[] = [];

	/** A part that isn't text goes by its name. */
	see(path: string) {
		if (/(?:^|\/)vbaProject\.bin$|^xl\/macrosheets\/./i.test(path)) this.mark('macros');
		// Whole tables, which pivot tables get their numbers from.
		if (/^xl\/model\/./i.test(path)) this.mark('pivot');
	}

	read(name: string, xml: string) {
		// Some programs write all names in small letters.
		const path = name.toLowerCase();
		if (path.endsWith('.rels')) return this.readLinks(path, xml);
		if (path.startsWith('docmetadata/')) for (const tag of tagsOf(xml, 'label')) this.add('label', valueOf(tag, 'siteId') || valueOf(tag, 'id'));
		if (path.startsWith('_xmlsignatures/')) this.mark('signature');
		if (path.startsWith('customxml/')) {
			if (xml.includes('<DataMashup')) this.add('connections', 'Power Query');
			// For a cover page, which needn't show them.
			for (const [, text] of xml.matchAll(/<Company(?:Address|Phone|Fax|Email)>([^<]+)/g)) this.add('variables', xmlText(text!));
		}
		if (path.startsWith('xl/')) this.readExcel(path, xml);
		if (path.startsWith('ppt/')) this.readPowerPoint(path, xml);
		if (path.startsWith('word/')) this.readWord(path, xml);
		if (DATED.test(path)) for (const [, day] of xml.matchAll(DATE)) this.add('dates', day!);
		if (TASKS.test(path))
			for (const tag of tagsOf(xml, 'Attribution|Assign|Unassign')) {
				this.add('people', valueOf(tag, 'userName'));
				this.add('people', mailIn(valueOf(tag, 'userId')));
			}
		for (const { 0: tag, index } of xml.matchAll(/<(?:\w+:)?(?:cNvPr|docPr)(?=[\s/>])[^<>]*>/g)) {
			if (isOn(tag, 'hidden') && !isStandIn(xml, tag, index)) this.count('objects', 1);
			for (const text of ['name', 'descr', 'title'].map((key) => valueOf(tag, key))) if (MEDIA_FILE.test(text) && !PLAIN_NAME.test(text)) this.add('pictures', shownPath(text));
		}
		this.count('cropped', tagsOf(xml, 'srcRect|imagedata').filter((tag) => /\s(?:[ltrb]|crop\w+)="[1-9]/.test(tag)).length);
		// Quick to rule out, as in nearly all parts.
		if (!xml.includes(':\\') && !xml.includes('\\\\') && !xml.includes('file://')) return;
		for (const [tag, text] of xml.matchAll(/<(?:\w+:)?(?:instrText|definedName)\b[^<>]*>([^<]*)|<[^<>]*>/g)) {
			if (KNOWN.test(tag)) continue;
			const found = PATH.exec(xmlText(text ?? '') || xmlText(tag.slice(1, -1)))?.[0];
			// In field codes each \ is there twice.
			if (found) this.add('paths', shownPath(found.trim()).replace(/(?!^)\\\\/g, '\\'));
		}
	}

	/** After the last part, what only makes sense together. */
	close() {
		if ([...this.hidingStyles].some((style) => this.usedStyles.has(style))) this.mark('text');
		const position = new Map(this.order.map((id, i) => [this.slides.get(id), i + 1]));
		for (const name of this.hiddenSlides) this.add('slides', String(position.get(name) ?? name));
	}

	private readLinks(path: string, xml: string) {
		for (const tag of tagsOf(xml, 'Relationship')) {
			const type = valueOf(tag, 'Type').split('/').at(-1)!;
			const target = valueOf(tag, 'Target');
			if (path === 'ppt/_rels/presentation.xml.rels' && type === 'slide') this.slides.set(valueOf(tag, 'Id'), target.split('/').at(-1)!.toLowerCase());
			// The template goes. A picture from an e-mail that isn't there has a number instead of an address.
			if (valueOf(tag, 'TargetMode') !== 'External' || type === 'attachedTemplate' || (type === 'hyperlink' && OPEN_LINK.test(target)) || /^cid:/i.test(target)) continue;
			this.add(type.startsWith('mailMerge') ? 'merge' : 'links', shownPath(target));
		}
	}

	private readExcel(path: string, xml: string) {
		if (/^xl\/workbook\d*\.xml$/.test(path)) {
			for (const tag of tagsOf(xml, 'sheet')) if (/hidden/i.test(valueOf(tag, 'state'))) this.add('sheets', valueOf(tag, 'name'));
			for (const tag of tagsOf(xml, 'fileSharing')) this.add('people', valueOf(tag, 'userName'));
			// “Priya Sharma - Personal View”
			for (const tag of tagsOf(xml, 'customWorkbookView')) if (isOn(tag, 'personalView')) this.add('people', valueOf(tag, 'name'));
			// From saving it as a web page
			for (const [, tag, text] of xml.matchAll(/(<(?:\w+:)?definedName\s[^<>]*>)([^<]*)/g)) if (/^HTML_(?:Name|Email)$/.test(valueOf(tag!, 'name'))) this.add('people', xmlText(text!).replace(/^"|"$/g, ''));
		} else if (path.startsWith('xl/worksheets/')) this.readSheet(xml);
		else if (path.includes('/pivotcachedefinition')) for (const tag of tagsOf(xml, 'pivotCacheDefinition')) this.add('people', valueOf(tag, 'refreshedBy'));
		else if (path.includes('/pivotcacherecords')) {
			this.mark('pivot');
			for (const tag of tagsOf(xml, 'pivotCacheRecords')) this.count('pivot', Number(valueOf(tag, 'count')));
		} else if (path === 'xl/connections.xml') {
			for (const tag of tagsOf(xml, 'connection')) {
				this.mark('connections');
				this.add('connections', valueOf(tag, 'name'));
			}
		} else if (path.startsWith('xl/revisions/')) {
			this.mark('history');
			for (const tag of tagsOf(xml, 'header|userInfo')) this.add('history', valueOf(tag, 'userName') || valueOf(tag, 'name'));
		} else if (XL_COMMENTS.test(path)) this.count('comments', tagsOf(xml, 'comment').length);
	}

	/** People often hide everything around a table, so only rows and columns with something in them count. */
	private readSheet(xml: string) {
		for (const tag of tagsOf(xml, 'scenario')) this.add('people', valueOf(tag, 'user'));
		if (!/\shidden="(?:1|true)"/.test(xml)) return;
		let from = -1;
		for (const { 0: tag, index } of xml.matchAll(/<(?:\w+:)?row(?=[\s/>])[^<>]*>|<\/(?:\w+:)?sheetData>/g)) {
			if (from >= 0 && /<(?:\w+:)?(?:v|is)>/.test(xml.slice(from, index))) this.count('rows', 1);
			from = tag.includes('hidden=') && isOn(tag, 'hidden') ? index : -1;
		}
		const hidden = tagsOf(xml, 'col').filter((tag) => isOn(tag, 'hidden'));
		if (!hidden.length) return;
		const used = new Set<number>();
		let column = 0;
		for (const [, name, about, value] of xml.matchAll(/<(?:\w+:)?(row|c)(?=[\s/>])([^<>]*)>(\s*<(?:\w+:)?(?:v|is|f)[\s>])?/g)) {
			// A cell that doesn't say where it is comes after the one before.
			const letters = /\sr="([A-Z]+)/.exec(about!)?.[1];
			column = name === 'row' ? 0 : letters ? columnNumber(letters) : column + 1;
			if (value) used.add(column);
		}
		const isHidden = new Uint8Array(16_385);
		for (const tag of hidden) isHidden.fill(1, Number(valueOf(tag, 'min')), Number(valueOf(tag, 'max')) + 1);
		this.count('columns', [...used].filter((n) => isHidden[n]).length);
	}

	private readPowerPoint(path: string, xml: string) {
		if (path === 'ppt/presentation.xml') this.order = tagsOf(xml, 'sldId').map((tag) => /\s\w+:id="([^"]*)"/.exec(tag)?.[1] ?? '');
		else if (/^ppt\/slides\/slide\d+\.xml$/.test(path)) {
			if (tagsOf(xml, 'sld').some((tag) => /^(?:0|false)$/.test(valueOf(tag, 'show')))) this.hiddenSlides.push(path.split('/').at(-1)!);
		} else if (path.startsWith('ppt/notesslides/')) {
			// The number of the slide is there, too, as a field.
			const [start, ...more] = xml.split('<a:fld');
			const words = start + more.map((part) => part.slice(part.lastIndexOf('</a:fld>'))).join('');
			if (/<a:t\b[^<>]*>[^<]*[^<\s]/.test(words)) this.count('notes', 1);
		} else if (path.startsWith('ppt/changesinfos/')) {
			this.mark('history');
			for (const tag of tagsOf(xml, 'chgData')) {
				this.add('history', valueOf(tag, 'name'));
				this.add('history', mailIn(valueOf(tag, 'userId')));
			}
		} else if (path.startsWith('ppt/comments/')) this.count('comments', tagsOf(xml, 'cm|reply').length);
	}

	private readWord(path: string, xml: string) {
		this.count('comments', path === 'word/comments.xml' ? tagsOf(xml, 'comment').length : 0);
		this.count('changes', (xml.match(/<w:(?!comment\b)\w+\s[^<>]*\bw:author="/g) ?? []).length);
		// Who may change a protected part
		for (const tag of tagsOf(xml, 'permStart')) this.add('people', valueOf(tag, 'ed'));
		if (path === 'word/settings.xml') {
			for (const tag of tagsOf(xml, 'docVar')) this.add('variables', valueOf(tag, 'name'));
			if (tagsOf(xml, 'mailMerge').length) this.mark('merge');
			for (const tag of tagsOf(xml, 'connectString')) this.add('merge', /Data Source=([^;"]+)/i.exec(valueOf(tag, 'val'))?.[1] ?? '');
		}
		if (/^word\/styles\w*\.xml$/.test(path)) {
			let style = '';
			for (const tag of tagsOf(xml, 'style|vanish')) {
				if (/^<w:style/.test(tag)) style = valueOf(tag, 'styleId');
				else if (isVanish(tag)) this.hidingStyles.add(style);
			}
			return;
		}
		for (const tag of tagsOf(xml, 'pStyle|rStyle')) this.usedStyles.add(valueOf(tag, 'val'));
		if (xml.includes('<w:vanish')) this.readHiddenText(xml);
	}

	private readHiddenText(xml: string) {
		let isParagraph = false;
		let isHidden = false;
		let words = '';
		for (const [tag, end, name, text] of xml.matchAll(/<(\/?)w:(r|pPr|vanish|t|delText)(?=[\s/>])[^<>]*>([^<]*)/g)) {
			// There it's only about the mark at the end of a paragraph.
			if (name === 'pPr') isParagraph = !end && !tag.includes('/>');
			else if (name === 'vanish') isHidden ||= !isParagraph && isVanish(tag);
			else if (name !== 'r') words += end ? '' : text;
			else {
				if (end && isHidden) this.add('text', xmlText(words).slice(0, 60));
				isHidden = false;
				words = '';
			}
		}
	}
}
