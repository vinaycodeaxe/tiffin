/** A resume as people fill it in, and the text of it that gets printed. */
import { uiLabel } from '@tiffin/core';
import {
	cleaner,
	colourIds,
	documentLanguages,
	linkFor,
	prose,
	shortAddress,
	webAddress,
	type Cleaner,
	type DocumentColour,
	type DocumentPaper,
	type Prose
} from './document-text';
import { newId, readChoice, readList, readPhoto, readText } from './work-file';

export const sectionKinds = ['summary', 'experience', 'education', 'skills', 'projects', 'certificates', 'languages', 'own'] as const;
export type SectionKind = (typeof sectionKinds)[number];

export interface ResumeEntry {
	id: string;
	/** The job, degree, project or certificate. */
	title: string;
	/** Who it was with: an employer, a school or an issuer. */
	org: string;
	place: string;
	/** Dates are printed as they're typed. */
	from: string;
	to: string;
	link: string;
	/** One point on each line. */
	details: string;
}

export interface ResumeSection {
	id: string;
	kind: SectionKind;
	heading: string;
	hidden: boolean;
	/** For a summary, skills, languages and own sections. */
	text: string;
	entries: ResumeEntry[];
}

export const resumeDesigns = [
	{ id: 'plain', label: 'One column' },
	{ id: 'classic', label: 'Classic' },
	{ id: 'columns', label: 'Two columns' }
] as const;
export type ResumeDesign = (typeof resumeDesigns)[number]['id'];

export interface Resume {
	name: string;
	headline: string;
	phone: string;
	email: string;
	place: string;
	/** One on each line. */
	links: string;
	/** A JPEG as a data URL, or nothing. */
	photo: string;
	sections: ResumeSection[];
	design: ResumeDesign;
	colour: DocumentColour;
	paper: DocumentPaper;
	language: string;
	/** Smaller text and margins, as far as they stay readable, to keep to one page. */
	onePage: boolean;
}

/** Characters for each text, and how many of the rest. */
export const RESUME_LIMITS = {
	name: 100, headline: 160, phone: 40, email: 120, place: 120, links: 800, heading: 80, text: 6000,
	title: 200, org: 200, date: 40, link: 300, details: 4000, sections: 20, entries: 30
};

/** The most a resume can hold: about fifteen pages. */
export const RESUME_LENGTH = 40_000;

export type Headings = Record<Exclude<SectionKind, 'own'> | 'contact', string>;

export const resumeHeadings: { en: Headings; hi: Headings } = {
	en: {
		summary: uiLabel('Professional summary'),
		experience: uiLabel('Work experience'),
		education: uiLabel('Education'),
		skills: uiLabel('Skills'),
		projects: uiLabel('Projects'),
		certificates: uiLabel('Certificates'),
		languages: uiLabel('Languages'),
		contact: uiLabel('Contact details')
	},
	hi: {
		summary: 'संक्षिप्त परिचय',
		experience: 'कार्य अनुभव',
		education: 'शैक्षणिक योग्यता',
		skills: 'कौशल',
		projects: 'परियोजनाएँ',
		certificates: 'प्रमाणपत्र',
		languages: 'भाषाएँ',
		contact: 'संपर्क'
	}
};

const ENTRY_KINDS: SectionKind[] = ['experience', 'education', 'projects', 'certificates', 'own'];
export const hasEntries = (kind: SectionKind) => ENTRY_KINDS.includes(kind);
export const hasText = (kind: SectionKind) => kind === 'own' || !hasEntries(kind);

export const blankEntry = (): ResumeEntry => ({ id: newId(), title: '', org: '', place: '', from: '', to: '', link: '', details: '' });

export const blankSection = (kind: SectionKind, heading: string): ResumeSection => ({
	id: newId(), kind, heading, hidden: false, text: '', entries: hasEntries(kind) && kind !== 'own' ? [blankEntry()] : []
});

export function blankResume(paper: DocumentPaper = 'a4', language = 'en', headings: Headings = resumeHeadings.en): Resume {
	return {
		name: '', headline: '', phone: '', email: '', place: '', links: '', photo: '',
		sections: sectionKinds.flatMap((kind) => (kind === 'own' ? [] : [blankSection(kind, headings[kind])])),
		design: 'plain', colour: 'blue', paper, language, onePage: false
	};
}

/** Made up, and it says so: example.com, companies called Example and a number nobody can have. It keeps the design. */
export function sampleResume(from: Resume): Resume {
	const section = (kind: keyof Headings & SectionKind, text: string, entries: ResumeEntry[] = []): ResumeSection => ({
		...blankSection(kind, resumeHeadings.en[kind]), text, entries
	});
	// Not as named properties, which would be taken for interface text and translated.
	const entry = (...[what, org, place, start, to, link, ...points]: [string, string, string, string, string, string, ...string[]]): ResumeEntry => {
		const blank = blankEntry();
		blank.title = what;
		return { ...blank, org, place, from: start, to, link, details: points.join('\n') };
	};
	return {
		...from,
		language: 'en',
		photo: '',
		name: 'Asha Verma',
		headline: 'Operations manager',
		phone: '+91 00000 00000',
		email: 'asha.verma@example.com',
		place: 'Pune, India',
		links: 'linkedin.com/in/example\nexample.com/asha',
		sections: [
			section('summary', 'Operations manager with eight years in food delivery and retail. I set up warehouses, train new teams and turn messy spreadsheets into reports that people read.'),
			section('experience', '', [
				entry(
					'Operations manager', 'Example Foods', 'Pune', 'Apr 2021', 'Present', '',
					'Run three warehouses with 45 people on two shifts',
					'Cut late deliveries from 12% to 4% by planning routes the evening before',
					'Wrote the training guide that every new team lead now starts with'
				),
				entry(
					'Store supervisor', 'Example Mart', 'Nagpur', 'Jun 2017', 'Mar 2021', '',
					'Led a team of 14 in a store open seven days a week',
					'Moved stock counts from paper to a shared spreadsheet, saving a day each month'
				)
			]),
			section('education', '', [entry('BCom, Accounting', 'Example College of Commerce', 'Nagpur', '2014', '2017', '', 'First class')]),
			section('skills', 'Planning: shift rosters, delivery routes, stock control\nTools: Excel, Google Sheets, Tally'),
			section('projects', '', [entry('Neighbourhood food bank', '', '', '2023', '', 'example.org/food-bank', 'Volunteer rota and stock list for 120 families')]),
			section('certificates', '', [entry('Food safety supervisor', 'Example Institute', '', '2022', '', '')]),
			section('languages', 'Hindi – first language\nMarathi – fluent\nEnglish – fluent')
		]
	};
}

const DESIGN_IDS = resumeDesigns.map((d) => d.id);

/** A resume from a file or a draft, whatever else that holds. */
export function readResume(from: Record<string, unknown>): Resume {
	const most = RESUME_LIMITS;
	return {
		name: readText(from.name, most.name),
		headline: readText(from.headline, most.headline),
		phone: readText(from.phone, most.phone),
		email: readText(from.email, most.email),
		place: readText(from.place, most.place),
		links: readText(from.links, most.links),
		photo: readPhoto(from.photo),
		sections: readList(from.sections, most.sections, (s) => {
			const kind = readChoice(s.kind, sectionKinds, 'own');
			const entries = readList(s.entries, most.entries, (e): ResumeEntry => ({
				id: newId(),
				title: readText(e.title, most.title),
				org: readText(e.org, most.org),
				place: readText(e.place, most.place),
				from: readText(e.from, most.date),
				to: readText(e.to, most.date),
				link: readText(e.link, most.link),
				details: readText(e.details, most.details)
			}));
			return {
				id: newId(), kind, heading: readText(s.heading, most.heading), hidden: s.hidden === true,
				text: hasText(kind) ? readText(s.text, most.text) : '', entries: hasEntries(kind) ? entries : []
			};
		}),
		design: readChoice(from.design, DESIGN_IDS, 'plain'),
		colour: readChoice(from.colour, colourIds, 'blue'),
		paper: readChoice(from.paper, ['a4', 'letter'], 'a4'),
		language: readChoice(from.language, Object.keys(documentLanguages), 'en'),
		onePage: from.onePage === true
	};
}

/** Headings that are still the usual ones in the old language change to the new one's. */
export function translateHeadings(sections: ResumeSection[], from: Headings | undefined, to: Headings): void {
	for (const section of sections) {
		const { kind } = section;
		if (kind !== 'own' && (section.heading === from?.[kind] || section.heading === resumeHeadings.en[kind] || section.heading === resumeHeadings.hi[kind]))
			section.heading = to[kind];
	}
}

export interface PrintedEntry {
	title: string;
	org: string;
	place: string;
	dates: string;
	link?: { text: string; href?: string };
	body: Prose[];
}

/** Skills or languages. With a label, they're a named group. */
export interface PrintedItems {
	label: string;
	items: string[];
}

export interface PrintedSection {
	kind: SectionKind;
	heading: string;
	prose: Prose[];
	entries: PrintedEntry[];
	items: PrintedItems[];
}

export interface PrintedResume {
	name: string;
	headline: string;
	contacts: { text: string; href?: string }[];
	/** Only those that aren't hidden and have something in them. */
	sections: PrintedSection[];
}

/** The commas of Arabic, Chinese and Japanese keyboards. They only divide skills, so the fonts needn't have them. */
const plainCommas = (section: Pick<ResumeSection, 'kind' | 'text'>) => (section.kind === 'skills' ? section.text.replace(/[،，、]/g, ', ') : section.text);

/** “Design: Figma, Canva” is a named group. Other lines are items, or several with commas between them. */
function groups(lines: string[], commas: boolean): PrintedItems[] {
	const out: PrintedItems[] = [];
	const split = (text: string) => (commas ? text.split(/\s*[,;•·|]\s*/) : [text]).map((item) => item.trim()).filter(Boolean);
	for (const line of lines) {
		const [, label, rest] = (commas && /^([^:,]{1,40}):\s*(\S.*)$/.exec(line)) || [];
		const items = split((rest ?? line).replace(/^[-*•]\s+/, ''));
		const last = out.at(-1);
		if (label) out.push({ label: label.trim(), items });
		else if (last && !last.label) last.items.push(...items);
		else out.push({ label: '', items });
	}
	return out.filter((group) => group.items.length);
}

function printedEntry(entry: ResumeEntry, { line, lines }: Cleaner): PrintedEntry | null {
	const [title, org, place, from, to, link] = [entry.title, entry.org, entry.place, entry.from, entry.to, entry.link].map(line) as [string, string, string, string, string, string];
	const body = prose(lines(entry.details), true);
	// Nothing is left of “https://”, as long as that's all there is.
	const address = shortAddress(link);
	if (!title && !org && !place && !from && !to && !address && !body.length) return null;
	return { title, org, place, dates: [from, to].filter(Boolean).join(' – '), body, ...(address ? { link: { text: address, href: webAddress(link) } } : {}) };
}

export function printedResume(resume: Resume, clean: Cleaner = cleaner()): PrintedResume {
	const { line, lines } = clean;
	const phone = line(resume.phone);
	const email = line(resume.email);
	const place = line(resume.place);
	return {
		name: line(resume.name),
		headline: line(resume.headline),
		contacts: [
			...(phone ? [{ text: phone, href: linkFor(phone) }] : []),
			...(email ? [{ text: email, href: linkFor(email) }] : []),
			...(place ? [{ text: place }] : []),
			...lines(resume.links).flatMap((text) => (shortAddress(text) ? [{ text: shortAddress(text), href: linkFor(text) }] : []))
		],
		sections: resume.sections.flatMap((section): PrintedSection[] => {
			if (section.hidden) return [];
			const { kind } = section;
			const texts = hasText(kind) ? lines(plainCommas(section)) : [];
			const listed = kind === 'skills' || kind === 'languages';
			const printed: PrintedSection = {
				kind,
				heading: line(section.heading),
				prose: listed ? [] : prose(texts, false),
				entries: hasEntries(kind) ? section.entries.flatMap((entry) => printedEntry(entry, clean) ?? []) : [],
				items: listed ? groups(texts, kind === 'skills') : []
			};
			return printed.prose.length || printed.entries.length || printed.items.length ? [printed] : [];
		})
	};
}

/** Everything typed, to find the letters it needs and how long it is. */
export const resumeTexts = (resume: Resume): string[] => [
	resume.name, resume.headline, resume.phone, resume.email, resume.place, resume.links,
	...resume.sections.flatMap((s) => (s.hidden ? [] : [s.heading, plainCommas(s), ...s.entries.flatMap((e) => [e.title, e.org, e.place, e.from, e.to, e.link, e.details])]))
];
