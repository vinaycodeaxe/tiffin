import { biodataTexts, printedBiodata, type Biodata } from '@tiffin/tools/lib/biodata';
import {
	cleaner,
	colourOf,
	documentLanguages,
	documentPapers
} from '@tiffin/tools/lib/document-text';
import { fileName, type Lay } from './sheets.svelte.js';

export const layBiodata: Lay<Biodata> = async (biodata, prepare) => {
	const { BIODATA_FACES, layoutBiodata } = await import('@tiffin/tools/lib/biodata-pages');
	const { design, colour, paper, language } = biodata;
	const { fonts, lost, problem, symbols } = await prepare(biodataTexts(biodata), BIODATA_FACES);
	const printed = printedBiodata(biodata, cleaner(lost));
	const { script } = documentLanguages[language]!;
	const look = {
		design,
		colour: colourOf(colour),
		...documentPapers[paper],
		photo: !!biodata.photo,
		tall: language === 'hi'
	};
	const layout = layoutBiodata(printed, look, fonts, biodata.onePage);
	const { name, heading, groups } = printed;
	const title = [name, heading].filter(Boolean).join(' – ') || 'Biodata';
	return {
		...layout,
		fonts,
		problem,
		symbols,
		blank: !name && !groups.length && !biodata.photo,
		name: fileName(name, 'Biodata'),
		alt: name || (language === 'hi' ? 'फ़ोटो' : 'Photo'),
		title,
		language,
		script,
		word: async (o, paint) => {
			const { biodataDocx } = await import('@tiffin/tools/lib/biodata-docx');
			const { tight, pages } = layout;
			return biodataDocx(printed, { look, tight, pages: pages.length, title, ...o }, fonts, paint);
		}
	};
};
