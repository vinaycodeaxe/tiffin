import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { slideScale, slideSize, writePptx, type Deck, type SlideImage, type SlideRun, type SlideText } from '../src/lib/pptx';

const run = (text: string, more: Partial<SlideRun> = {}): SlideRun => ({ text, size: 18, font: 'Arial', color: '#112233', ...more });
const box = (runs: SlideRun[], more: Partial<SlideText> = {}): SlideText => ({ kind: 'text', x: 10, y: 20, w: 300, h: 40, paragraphs: [{ runs }], ...more });
const picture = (seed: number): SlideImage => ({ type: 'image/png', data: new Uint8Array([137, 80, 78, 71, seed]) });

function open(deck: Deck) {
	const files = unzipSync(writePptx(deck));
	const text = Object.fromEntries(Object.entries(files).filter(([n]) => /\.(xml|rels)$/.test(n)).map(([n, b]) => [n, strFromU8(b)]));
	return { files, text };
}

/** Every start tag has its end tag, in order. */
function wellFormed(xml: string) {
	const open: string[] = [];
	for (const [, close, name, self] of xml.matchAll(/<(\/?)([\w:]+)(?:\s+[\w:]+="[^"<]*")*\s*(\/?)>/g)) {
		if (close) expect(open.pop()).toBe(name);
		else if (!self) open.push(name!);
	}
	expect(open).toEqual([]);
	expect(xml.replace(/<\?xml[^>]*\?>/, '').replace(/<[^>]*>/g, '')).not.toMatch(/[<>]|&(?!amp;|lt;|gt;|quot;)/);
}

const everything: Deck = {
	width: 720, height: 405, title: 'Plans & <notes>',
	slides: [
		{ background: { color: '#0f4c5c' }, items: [box([run('Title')], { title: true }), box([run('Turned')], { rotate: -90 })] },
		{ background: { image: picture(1) }, items: [box([run('Site', { link: 'https://example.org/?a=1&b=2' })]), { kind: 'picture', x: 1, y: 2, w: 30, h: 40, image: picture(2), alt: 'A "tree"' }] },
		{ background: { image: picture(1) }, items: [box([run('हिन्दी', { complexFont: 'Nirmala UI' })])] },
		{ items: [] }
	]
};

describe('PowerPoint files', () => {
	it('declares every part and points only at parts that exist', () => {
		const { files, text } = open(everything);
		const types = text['[Content_Types].xml']!;
		for (const name of Object.keys(files)) {
			const extension = /\.(\w+)$/.exec(name)![1]!;
			expect(types.includes(`PartName="/${name}"`) || (extension !== 'xml' && types.includes(`Extension="${extension}"`)) || name === '[Content_Types].xml', name).toBe(true);
		}
		for (const [name, xml] of Object.entries(text)) {
			wellFormed(xml);
			if (!name.endsWith('.rels')) {
				const rels = text[name.replace(/([^/]+)$/, '_rels/$1.rels')] ?? '';
				for (const [, id] of xml.matchAll(/r:(?:id|embed)="(\w+)"/g)) expect(rels, `${name} ${id}`).toContain(`Id="${id}"`);
				const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
				expect(new Set(ids).size).toBe(ids.length);
				continue;
			}
			const folder = name.replace(/_rels\/[^/]+$/, '');
			for (const [, target, outside] of xml.matchAll(/Target="([^"]+)"( TargetMode="External")?/g)) {
				if (outside) continue;
				expect(files, `${name} → ${target}`).toHaveProperty([new URL(target!, `file:///${folder}`).pathname.slice(1)]);
			}
		}
	});

	it('writes text as typed, without characters XML can’t hold', () => {
		const { text } = open({ width: 720, height: 405, slides: [{ items: [box([run('a < b & "c" \u0007\ud800 नमस्ते 🙂')])] }] });
		expect(text['ppt/slides/slide1.xml']).toContain('<a:t>a &lt; b &amp; &quot;c&quot;  नमस्ते 🙂</a:t>');
	});

	it('links only to web and mail addresses', () => {
		const { text } = open({ width: 720, height: 405, slides: [{ items: [box([run('a', { link: 'https://example.org/' }), run('b', { link: 'file:///etc/passwd' }), run('c', { link: 'javascript:alert(1)' })])] }] });
		expect(text['ppt/slides/_rels/slide1.xml.rels']!.match(/TargetMode="External"/g)).toHaveLength(1);
		expect(text['ppt/slides/slide1.xml']!.match(/hlinkClick /g)).toHaveLength(1);
	});

	it('stores a picture used on several slides once', () => {
		const { files } = open(everything);
		expect(Object.keys(files).filter((n) => n.startsWith('ppt/media/'))).toEqual(['ppt/media/image1.png', 'ppt/media/image2.png']);
	});

	it('uses slide backgrounds, or locked pictures in a presentation with other pictures', () => {
		const plain = open({ ...everything, slides: [everything.slides[2]!] }).text;
		expect(plain['ppt/slides/slide1.xml']).toMatch(/<p:bg>.*<a:blip /);
		const { text } = open(everything);
		expect(text['ppt/slides/slide1.xml']).toMatch(/<p:bg>.*0F4C5C/);
		for (const n of [2, 3]) expect(text[`ppt/slides/slide${n}.xml`]).not.toContain('<p:bg>');
		const [back, front] = text['ppt/slides/slide2.xml']!.split('<p:pic>').slice(1);
		expect(back).toMatch(/noMove="1".*<a:ext cx="9144000" cy="5143500"\/>/);
		expect(front).toContain('descr="A &quot;tree&quot;"');
	});

	it('gives slides the shape most pages have', () => {
		const [wide, a4] = [{ width: 960, height: 540 }, { width: 595, height: 842 }];
		expect(slideSize([a4, wide, wide, { width: 480, height: 270 }])).toEqual({ ...wide, others: [0] });
		expect(slideSize([{ width: 36, height: 72 }])).toEqual({ width: 72, height: 144, others: [] });
	});

	it('keeps slides within PowerPoint’s limits', () => {
		expect(slideScale(595, 842)).toBe(1);
		expect(slideScale(40, 200)).toBeCloseTo(72 / 40);
		expect(8000 * slideScale(8000, 3000)).toBeCloseTo(56 * 72);
		const { text } = open({ width: 20, height: 9000, slides: [{ items: [] }] });
		expect(text['ppt/presentation.xml']).toContain('<p:sldSz cx="914400" cy="51206400"/>');
	});
});
