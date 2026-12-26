/** A marriage biodata as people fill it in, and the text of it that gets printed. */
import { cleaner, colourIds, linkFor, type Cleaner, type DocumentColour, type DocumentPaper } from './document-text';
import { newId, readChoice, readList, readPhoto, readText } from './work-file';

export const biodataLanguages = ['en', 'hi'] as const;
export type BiodataLanguage = (typeof biodataLanguages)[number];

/**
 * What a field can be called in the document, in English and Hindi. These aren't interface text: they're printed as
 * they stand here, whatever language the page is in.
 */
const NAMES = {
	name: ['Name', 'नाम'],
	birthDate: ['Date of birth', 'जन्म तिथि'],
	height: ['Height', 'ऊँचाई'],
	maritalStatus: ['Marital status', 'वैवाहिक स्थिति'],
	languages: ['Languages', 'भाषाएँ'],
	interests: ['Interests', 'रुचियाँ'],
	education: ['Education', 'शिक्षा'],
	occupation: ['Occupation', 'व्यवसाय'],
	employer: ['Employer', 'नियोक्ता'],
	workplace: ['Place of work', 'कार्यस्थल'],
	fatherName: ['Father’s name', 'पिता का नाम'],
	fatherWork: ['Father’s occupation', 'पिता का व्यवसाय'],
	motherName: ['Mother’s name', 'माता का नाम'],
	motherWork: ['Mother’s occupation', 'माता का व्यवसाय'],
	siblings: ['Brothers and sisters', 'भाई-बहन'],
	homeTown: ['Home town', 'मूल निवास'],
	contactPerson: ['Contact person', 'संपर्क व्यक्ति'],
	phone: ['Phone', 'फ़ोन'],
	email: ['Email', 'ईमेल'],
	address: ['Address', 'पता'],
	about: ['About me', 'मेरे बारे में'],
	birthTime: ['Time of birth', 'जन्म समय'],
	birthPlace: ['Place of birth', 'जन्म स्थान'],
	bloodGroup: ['Blood group', 'रक्त समूह'],
	diet: ['Diet', 'आहार'],
	income: ['Annual income', 'वार्षिक आय'],
	motherTongue: ['Mother tongue', 'मातृभाषा'],
	hopes: ['Hopes for a partner', 'जीवनसाथी से अपेक्षाएँ'],
	religion: ['Religion', 'धर्म'],
	community: ['Community', 'समुदाय'],
	caste: ['Caste', 'जाति'],
	subcaste: ['Sub-caste', 'उपजाति'],
	gotra: ['Gotra', 'गोत्र'],
	rashi: ['Rashi', 'राशि'],
	nakshatra: ['Nakshatra', 'नक्षत्र'],
	manglik: ['Manglik', 'मांगलिक']
} satisfies Record<string, [string, string]>;
export type FieldKey = keyof typeof NAMES;
export const fieldKeys = Object.keys(NAMES) as FieldKey[];

const GROUPS = {
	personal: ['Personal details', 'व्यक्तिगत जानकारी'],
	work: ['Education and work', 'शिक्षा और व्यवसाय'],
	family: ['Family details', 'पारिवारिक जानकारी'],
	contact: ['Contact details', 'संपर्क जानकारी'],
	own: ['', '']
} satisfies Record<string, [string, string]>;
export type GroupKey = keyof typeof GROUPS;
export const groupKeys = Object.keys(GROUPS) as GroupKey[];

/** What a new biodata starts with. Religion, community, caste and horoscope are only there once they're added. */
const START: Record<Exclude<GroupKey, 'own'>, FieldKey[]> = {
	personal: ['name', 'birthDate', 'height', 'maritalStatus', 'languages', 'interests'],
	work: ['education', 'occupation', 'employer', 'workplace'],
	family: ['fatherName', 'fatherWork', 'motherName', 'motherWork', 'siblings', 'homeTown'],
	contact: ['contactPerson', 'phone', 'email', 'address']
};

const at = (language: BiodataLanguage) => biodataLanguages.indexOf(language) as 0 | 1;
export const fieldName = (key: FieldKey, language: BiodataLanguage) => NAMES[key][at(language)];
export const groupName = (key: GroupKey, language: BiodataLanguage) => GROUPS[key][at(language)];
export const biodataTitle = (language: BiodataLanguage) => ['Biodata', 'बायोडाटा'][at(language)]!;

/** Words some families put first. They're in the order of their letters, and none is chosen until someone does. */
export const openings = [
	'Bismillah ir-Rahman ir-Rahim',
	'God is love',
	'Praise the Lord',
	'With the blessings of our elders',
	'॥ ॐ ॥',
	'जय जिनेन्द्र',
	'नमो बुद्धाय',
	'बिस्मिल्लाहिर्रहमानिर्रहीम',
	'शुभ विवाह',
	'॥ श्री गणेशाय नमः ॥',
	'ੴ ਸਤਿਗੁਰ ਪ੍ਰਸਾਦਿ'
];

export interface BiodataField {
	id: string;
	/** Which of the known fields it is. Empty for a person's own. */
	key: FieldKey | '';
	label: string;
	value: string;
}

export interface BiodataGroup {
	id: string;
	key: GroupKey;
	heading: string;
	hidden: boolean;
	fields: BiodataField[];
}

export const biodataDesigns = [
	{ id: 'leaves', label: 'Leaves' },
	{ id: 'arch', label: 'Arch' },
	{ id: 'weave', label: 'Weave' },
	{ id: 'plain', label: 'No border' }
] as const;
export type BiodataDesign = (typeof biodataDesigns)[number]['id'];

export interface Biodata {
	opening: string;
	heading: string;
	photo: string;
	groups: BiodataGroup[];
	design: BiodataDesign;
	colour: DocumentColour;
	paper: DocumentPaper;
	language: BiodataLanguage;
	onePage: boolean;
}

export const BIODATA_LIMITS = { opening: 120, heading: 80, label: 60, value: 1500, groups: 12, fields: 40 };
/** A longer name stays in its row, as the large one at the top has to fit on the page. */
const LARGE_NAME = 100;
/** The most a biodata can hold: about ten pages. */
export const BIODATA_LENGTH = 20_000;

export const blankField = (key: FieldKey | '', language: BiodataLanguage): BiodataField => ({
	id: newId(), key, label: key ? fieldName(key, language) : '', value: ''
});

export const blankGroup = (key: GroupKey, language: BiodataLanguage): BiodataGroup => ({
	id: newId(), key, heading: groupName(key, language), hidden: false,
	fields: key === 'own' ? [blankField('', language)] : START[key].map((name) => blankField(name, language))
});

export function blankBiodata(paper: DocumentPaper = 'a4', language: BiodataLanguage = 'en'): Biodata {
	return {
		opening: '', heading: biodataTitle(language), photo: '',
		groups: (Object.keys(START) as GroupKey[]).map((key) => blankGroup(key, language)),
		design: 'leaves', colour: 'red', paper, language, onePage: true
	};
}

const SAMPLE: Partial<Record<FieldKey, [string, string]>> = {
	name: ['Asha Verma', 'आशा वर्मा'],
	birthDate: ['14 March 1998', '14 मार्च 1998'],
	height: ['5 ft 4 in (163 cm)', '5 फ़ुट 4 इंच (163 सेमी)'],
	maritalStatus: ['Never married', 'अविवाहित'],
	languages: ['Hindi, Marathi, English', 'हिन्दी, मराठी, अंग्रेज़ी'],
	interests: ['Classical singing, cooking, weekend treks', 'शास्त्रीय गायन, पाककला, पहाड़ों की सैर'],
	education: ['BCom, Example College of Commerce, Nagpur', 'बी.कॉम., उदाहरण वाणिज्य महाविद्यालय, नागपुर'],
	occupation: ['Operations manager', 'संचालन प्रबंधक'],
	employer: ['Example Foods', 'उदाहरण फ़ूड्स'],
	workplace: ['Pune', 'पुणे'],
	fatherName: ['Suresh Verma', 'सुरेश वर्मा'],
	fatherWork: ['Retired school teacher', 'सेवानिवृत्त शिक्षक'],
	motherName: ['Meena Verma', 'मीना वर्मा'],
	motherWork: ['Runs a tailoring shop', 'सिलाई की दुकान चलाती हैं'],
	siblings: ['One younger brother, studying engineering', 'एक छोटा भाई, इंजीनियरिंग की पढ़ाई कर रहा है'],
	homeTown: ['Nagpur, Maharashtra', 'नागपुर, महाराष्ट्र'],
	contactPerson: ['Suresh Verma (father)', 'सुरेश वर्मा (पिता)'],
	phone: ['+91 00000 00000', '+91 00000 00000'],
	email: ['verma.family@example.com', 'verma.family@example.com'],
	address: ['Flat 4, Example Apartments, Station Road, Nagpur 440001', 'फ़्लैट 4, उदाहरण अपार्टमेंट, स्टेशन रोड, नागपुर 440001']
};

/** Made up, and it says so: example.com, places called Example and a number nobody can have. It keeps the design. */
export function sampleBiodata(from: Biodata, photo: string): Biodata {
	const { language } = from;
	const blank = blankBiodata(from.paper, language);
	for (const field of blank.groups.flatMap((group) => group.fields))
		field.value = (field.key && SAMPLE[field.key]?.[at(language)]) || '';
	return { ...from, opening: '', heading: blank.heading, groups: blank.groups, photo };
}

const DESIGN_IDS = biodataDesigns.map((d) => d.id);

/** A biodata from a file or a draft, whatever else that holds. */
export function readBiodata(from: Record<string, unknown>): Biodata {
	const most = BIODATA_LIMITS;
	return {
		opening: readText(from.opening, most.opening),
		heading: readText(from.heading, most.heading),
		photo: readPhoto(from.photo),
		groups: readList(from.groups, most.groups, (g): BiodataGroup => ({
			id: newId(),
			key: readChoice(g.key, groupKeys, 'own'),
			heading: readText(g.heading, most.heading),
			hidden: g.hidden === true,
			fields: readList(g.fields, most.fields, (f): BiodataField => ({
				id: newId(),
				key: readChoice(f.key, ['', ...fieldKeys], ''),
				label: readText(f.label, most.label),
				value: readText(f.value, most.value)
			}))
		})),
		design: readChoice(from.design, DESIGN_IDS, 'leaves'),
		colour: readChoice(from.colour, colourIds, 'red'),
		paper: readChoice(from.paper, ['a4', 'letter'], 'a4'),
		language: readChoice(from.language, biodataLanguages, 'en'),
		onePage: from.onePage !== false
	};
}

/** Labels and headings that are still the usual ones change to the other language. Renamed ones stay. */
export function translateBiodata(biodata: Biodata, to: BiodataLanguage): void {
	const usual = (names: readonly string[], text: string) => names.includes(text);
	if (biodataLanguages.some((l) => biodataTitle(l) === biodata.heading)) biodata.heading = biodataTitle(to);
	for (const group of biodata.groups) {
		if (group.key !== 'own' && usual(GROUPS[group.key], group.heading)) group.heading = groupName(group.key, to);
		for (const field of group.fields) if (field.key && usual(NAMES[field.key], field.label)) field.label = fieldName(field.key, to);
	}
	biodata.language = to;
}

export interface PrintedRow {
	label: string;
	/** One or more lines. */
	value: string[];
	href?: string;
}

export interface PrintedBiodata {
	opening: string;
	heading: string;
	/** Set large at the top. It's the Name field, as long as that comes first, keeps its label and isn't very long. */
	name: string;
	groups: { heading: string; rows: PrintedRow[] }[];
}

export function printedBiodata(biodata: Biodata, { line, lines }: Cleaner = cleaner()): PrintedBiodata {
	const shown = biodata.groups.filter((group) => !group.hidden);
	const first = shown[0]?.fields.find((field) => lines(field.value).length);
	const lead = first?.key === 'name' && first.label === fieldName('name', biodata.language) && line(first.value).length <= LARGE_NAME ? first : undefined;
	return {
		opening: line(biodata.opening),
		heading: line(biodata.heading),
		name: lead ? line(lead.value) : '',
		groups: shown.flatMap((group) => {
			const rows = group.fields.flatMap((field): PrintedRow[] => {
				const value = lines(field.value);
				if (!value.length || field === lead) return [];
				const href = (field.key === 'phone' || field.key === 'email') && value.length === 1 ? linkFor(value[0]!) : undefined;
				return [{ label: line(field.label), value, ...(href ? { href } : {}) }];
			});
			return rows.length ? [{ heading: line(group.heading), rows }] : [];
		})
	};
}

/** Everything typed, to find the letters it needs and how long it is. */
export const biodataTexts = (biodata: Biodata): string[] => [
	biodata.opening, biodata.heading,
	...biodata.groups.flatMap((g) => (g.hidden ? [] : [g.heading, ...g.fields.flatMap((f) => (f.value.trim() ? [f.label, f.value] : []))]))
];
