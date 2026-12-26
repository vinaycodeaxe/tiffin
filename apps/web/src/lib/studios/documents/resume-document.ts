import {
	cleaner,
	colourOf,
	documentLanguages,
	documentPapers
} from '@tiffin/tools/lib/document-text';
import {
	printedResume,
	resumeHeadings,
	resumeTexts,
	type Headings,
	type Resume
} from '@tiffin/tools/lib/resume';
import { language as interfaceLanguage, tr } from '#lib/i18n/messages.svelte.js';
import { fileName, type Lay } from './sheets.svelte.js';

/** The languages a resume can be in: English, Hindi and the interface's own, if the fonts have its letters. */
export function resumeLanguages(current: string): string[] {
	const own = interfaceLanguage.current;
	return [...new Set(['en', 'hi', own, current])].filter((id) => id in documentLanguages);
}

export function headingsIn(language: string): Headings {
	if (language === 'hi') return resumeHeadings.hi;
	const { en } = resumeHeadings;
	if (language !== interfaceLanguage.current) return en;
	return Object.fromEntries(
		Object.entries(en).map(([kind, heading]) => [kind, tr(heading)])
	) as unknown as Headings;
}

export const layResume: Lay<Resume> = async (resume, prepare) => {
	const { layoutResume, RESUME_FACE } = await import('@tiffin/tools/lib/resume-pages');
	const { design, colour, paper, language } = resume;
	const { contact } = headingsIn(language);
	const texts = [...resumeTexts(resume), contact];
	const { fonts, lost, problem, symbols } = await prepare(texts, [RESUME_FACE[design]]);
	const printed = printedResume(resume, cleaner(lost));
	const { script } = documentLanguages[language]!;
	const look = {
		design,
		colour: colourOf(colour),
		...documentPapers[paper],
		contact,
		photo: !!resume.photo,
		tall: script !== 'latin'
	};
	const layout = layoutResume(printed, look, fonts, resume.onePage);
	const { name, headline, contacts, sections } = printed;
	const title = [name, language === 'hi' ? 'रिज़्यूमे' : 'Resume'].filter(Boolean).join(' – ');
	return {
		...layout,
		fonts,
		problem,
		symbols,
		blank: !name && !headline && !contacts.length && !sections.length && !resume.photo,
		name: fileName(name, 'Resume'),
		alt: name || 'Photo',
		title,
		language,
		script,
		word: async (o, paint) => {
			const { resumeDocx } = await import('@tiffin/tools/lib/resume-docx');
			const { tight, pages } = layout;
			return resumeDocx(printed, { look, tight, pages: pages.length, title, ...o }, fonts, paint);
		}
	};
};
