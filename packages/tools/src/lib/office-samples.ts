/** Small invented Office documents for "Try an example", put together on the spot. */
import { strToU8, zipSync, type Zippable } from 'fflate';
import { base64ToBytes } from './codec';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NAMES = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export const run = (text: string, look = '') => `<w:r>${look ? `<w:rPr>${look}</w:rPr>` : ''}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
export const block = (content: string, settings = '') => `<w:p>${settings ? `<w:pPr>${settings}</w:pPr>` : ''}${content.startsWith('<') ? content : run(content)}</w:p>`;
export const heading = (text: string, level = 1) => block(text, `<w:pStyle w:val="${level ? `Heading${level}` : 'Title'}"/>`);
export const item = (content: string, list: 1 | 2, level = 0) => block(content, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`);
export const table = (rows: string[][]) =>
	`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${rows[0]!.map(() => '<w:gridCol w:w="3000"/>').join('')}</w:tblGrid>${rows
		.map((row, i) => `<w:tr>${row.map((cell) => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${block(cell.startsWith('<') ? cell : run(cell, i ? '' : '<w:b/>'))}</w:tc>`).join('')}</w:tr>`)
		.join('')}</w:tbl>`;

const STYLES = `<w:styles ${NAMES}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="48"/></w:rPr></w:style>
${[1, 2, 3].map((level) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="1F4E79"/><w:sz w:val="${36 - level * 4}"/></w:rPr></w:style>`).join('\n')}
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`;

const level = (depth: number, format: string, text: string) => `<w:lvl w:ilvl="${depth}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (depth + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
const NUMBERING = `<w:numbering ${NAMES}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${level(0, 'decimal', '%1.')}${level(1, 'lowerLetter', '%2)')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${level(0, 'bullet', '•')}${level(1, 'bullet', '–')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

interface Extras {
	comments?: string;
	footnotes?: string;
	header?: string;
	/** Addresses of links, by relationship id. */
	links?: Record<string, string>;
	picture?: Uint8Array;
}

/** A Word document with the given body. */
export function wordFile(body: string, { comments, footnotes, header, links = {}, picture }: Extras = {}): Uint8Array {
	const types: string[] = [];
	const relations: string[] = [];
	const files: Zippable = {};
	const part = (name: string, type: string, content: string) => {
		files[`word/${name}.xml`] = strToU8(XML + content);
		types.push(`<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`);
		if (name !== 'document') relations.push(`<Relationship Id="${name}" Type="${OFFICE}/${type}" Target="${name}.xml"/>`);
	};
	part('document', 'document.main', `<w:document ${NAMES}><w:body>${body}<w:sectPr>${header ? '<w:headerReference w:type="default" r:id="header"/>' : ''}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`);
	part('styles', 'styles', STYLES);
	part('numbering', 'numbering', NUMBERING);
	if (comments) part('comments', 'comments', `<w:comments ${NAMES}>${comments}</w:comments>`);
	if (footnotes) part('footnotes', 'footnotes', `<w:footnotes ${NAMES}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${footnotes}</w:footnotes>`);
	if (header) part('header', 'header', `<w:hdr ${NAMES}>${header}</w:hdr>`);
	if (picture) {
		files['word/media/image1.png'] = [picture, { level: 0 }];
		relations.push(`<Relationship Id="picture" Type="${OFFICE}/image" Target="media/image1.png"/>`);
	}
	for (const [id, url] of Object.entries(links)) relations.push(`<Relationship Id="${id}" Type="${OFFICE}/hyperlink" Target="${escape(url)}" TargetMode="External"/>`);
	const list = (items: string[]) => strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`);
	return zipSync({
		'[Content_Types].xml': strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${types.join('')}</Types>`),
		'_rels/.rels': list([`<Relationship Id="main" Type="${OFFICE}/officeDocument" Target="word/document.xml"/>`]),
		'word/_rels/document.xml.rels': list(relations),
		...files
	});
}

const STALL = 'iVBORw0KGgoAAAANSUhEUgAAAHgAAABIBAMAAADPMCxMAAAAGFBMVEX27NYYJkb/wU0ulo7mbmL///8AAAAAAAAHA1nmAAAAeElEQVR42mMQpAAwjGqmrWYhJSWyNQP1IulmIF0vQjdpmiF6lRTprhnqari76acZphfm7lHNgzaqBi55UparKMrPlJUkg6n0NDY2cXGBEoYk8EY1Dy3NgqFwEEgSb1TzCNEMAgihAJJ4o5pHNY9qxqV5FIyCUYAKAGYGMGbJZoFLAAAAAElFTkSuQmCC';

/** A guide with headings, lists, a table, a link, a footnote and a picture. */
export function sampleGuide(): Uint8Array {
	const drawing = '<w:r><w:drawing><wp:inline><wp:extent cx="2286000" cy="1371600"/><wp:docPr id="1" name="Picture 1" descr="A row of striped market stalls at night"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="stalls.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="picture"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2286000" cy="1371600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
	return wordFile(
		heading('Stallholder guide', 0) +
			block(run('Welcome to the ') + run('Canal Street night market', '<w:b/>') + run('. Please read this before your first Friday.')) +
			block(drawing) +
			heading('Setting up') +
			item('Arrive between 3 and 4 in the afternoon.', 1) +
			item('Find your pitch number on the kerb.', 1) +
			item('Check that you have:', 1) +
			item('a cover for rain', 1, 1) +
			item('a light that runs on batteries', 1, 1) +
			item('Tell a steward when you are ready.', 1) +
			heading('Fees') +
			table([['Pitch', 'Size', 'Fee'], ['Small', '2 × 2 m', '35'], ['Large', '4 × 2 m', '60']]) +
			block(run('Fees are due a week ahead.') + '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r>') +
			heading('Questions') +
			item(run('Ask a steward in a ') + run('yellow', '<w:i/>') + run(' vest.'), 2) +
			item(`${run('Read more on ')}<w:hyperlink r:id="site">${run('our website', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>${run('.')}`, 2),
		{ footnotes: `<w:footnote w:id="1">${block(run('First-time stallholders pay half.'))}</w:footnote>`, links: { site: 'https://nightmarket.example/stalls' }, picture: base64ToBytes(STALL) }
	);
}

/** Two versions of an agreement. The second also has a tracked change and a comment. */
export function sampleAgreement(version: 1 | 2): Uint8Array {
	const second = version === 2;
	const by = 'w:author="Ines Varga" w:date="2026-05-14T10:00:00Z"';
	const damage = block('The hirer pays for any damage to the building or its furniture during the event.');
	return wordFile(
		heading('Room hire agreement', 0) +
			block(second ? 'This agreement is between Willow Lane Hall and the hirer named below. It covers up to three events.' : 'This agreement is between Willow Lane Hall and the hirer named below. It covers one event only.') +
			heading('Times and fees') +
			block(run('The hall is open from ') + run('8 am', second ? '<w:b/>' : '') + run(' until 10 pm.')) +
			block(second ? `${run('A deposit of 150 is due ')}<w:del w:id="1" ${by}><w:r><w:delText xml:space="preserve">two weeks</w:delText></w:r></w:del><w:ins w:id="2" ${by}>${run('ten days')}</w:ins>${run(' before the event.')}` : 'A deposit of 100 is due two weeks before the event.') +
			table([['Room', 'Fee per hour'], ['Main hall', second ? '45' : '40'], ...(second ? [] : [['Kitchen', '15']]), ['Garden room', '20'], ...(second ? [['Stage', '25']] : [])]) +
			heading('Care of the hall') +
			(second ? '' : damage) +
			item('Leave the hall as you found it.', 1) +
			(second ? '' : item('Do not move the piano.', 1)) +
			item('Turn off the heating when you leave.', 1) +
			(second ? item('Take your rubbish home with you.', 1) : '') +
			block(`${second ? '<w:commentRangeStart w:id="0"/>' : ''}${run('Smoking is not allowed anywhere on the site.')}${second ? '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>' : ''}`, second ? '<w:jc w:val="center"/>' : '') +
			(second ? damage : '') +
			block('Please sign both copies and return one of them to the office.'),
		{ header: block(second ? 'Draft 2, 9 June' : 'Draft 1, 2 June'), ...(second ? { comments: `<w:comment w:id="0" ${by} w:initials="IV">${block('Does this include the garden?')}</w:comment>` } : {}) }
	);
}
