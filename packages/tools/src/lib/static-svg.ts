import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { MAX_SIDE } from './creator';
import { parseXml } from './trusted-xml';

export const svgBytes = 512_000;
const namespace = 'http://www.w3.org/2000/svg';
const geometry: Record<string, string[]> = {
	svg: ['width','height','viewBox','preserveAspectRatio','version','xmlns'],
	g: [],
	path: ['d'],
	rect: ['x','y','width','height','rx','ry'],
	circle: ['cx','cy','r'],
	ellipse: ['cx','cy','rx','ry'],
	line: ['x1','y1','x2','y2'],
	polyline: ['points'],
	polygon: ['points']
};
const presentation = [
	'id','fill','stroke','color','fill-rule','stroke-width','stroke-linejoin','stroke-linecap',
	'stroke-miterlimit','opacity','fill-opacity','stroke-opacity','transform'
];

function unsupported(what: string): never {
	throw new ToolError(
		phrase('Unsupported SVG: {what}. Use only static shapes, paths, groups and solid colours.', { what: phrase(what) })
	);
}

/** Keep significant digits intact. Only remove redundant punctuation, signs and zeroes. */
function decimal(raw: string) {
	if (raw.length > 48 || Math.abs(Number(raw)) > 1_000_000) unsupported(uiLabel('number outside the supported range'));
	const [part, exponent] = raw.split(/e/i);
	let number = part!.replace(/^\+/, '').replace(/^(-?)0+(?=\d)/, '$1');
	if (number.includes('.')) {
		number = number.replace(/0+$/, '').replace(/\.$/, '').replace(/^(-?)0\./, '$1.');
		if (number === '' || number === '-') number = '0';
	}
	return exponent === undefined ? number : `${number}e${exponent}`;
}

/** Parse whole lists, including compact path coordinates such as 10-5, but not stray units or commas. */
function numbers(text: string, path = false) {
	const result: string[] = [];
	let end = 0;
	for (const match of text.matchAll(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g)) {
		const gap = text.slice(end, match.index);
		const valid = !end ? !gap.trim() : gap ? ['', ','].includes(gap.trim()) : path && /^[+-]/.test(match[0]);
		if (!valid || result.length >= 20_000) unsupported(uiLabel('invalid or excessive coordinates'));
		result.push(decimal(match[0]));
		end = match.index + match[0].length;
	}
	if (text.slice(end).trim()) unsupported(uiLabel('unrecognised coordinate'));
	return result;
}

const arity: Record<string,number> = { m:2, l:2, h:1, v:1, c:6, s:4, q:4, t:2, a:7, z:0 };

export function compactPath(d: string) {
	if (!/^[Mm]/.test(d) || d.length > 100_000) unsupported(uiLabel('invalid or oversized path'));
	const parts: string[] = [];
	for (const match of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
		const command = match[1]!;
		const count = arity[command.toLowerCase()]!;
		const values = numbers(match[2]!, true);
		if (count ? !values.length || values.length % count : values.length) unsupported(uiLabel('incomplete path command'));
		if (command.toLowerCase() === 'a') {
			for (let i=0; i<values.length; i+=7)
				if (Number(values[i]) < 0 || Number(values[i+1]) < 0 || !/^[01]$/.test(values[i+3]!) || !/^[01]$/.test(values[i+4]!))
					unsupported(uiLabel('invalid arc'));
		}
		parts.push(command + values.join(' ').replace(/ -/g,'-'));
	}
	return parts.join('');
}

function transform(value: string) {
	const counts: Record<string, number[]> = { translate:[1,2], scale:[1,2], rotate:[1,3], matrix:[6] };
	const list: string[] = [];
	let end = 0;
	for (const m of value.matchAll(/(translate|scale|rotate|matrix)\s*\(([^()]*)\)/g)) {
		const values = numbers(m[2]!);
		if (!counts[m[1]!]!.includes(values.length) || list.length >= 8 || !['', ','].includes(value.slice(end,m.index).trim()))
			unsupported('transform');
		list.push(`${m[1]}(${values.join(' ')})`);
		end = m.index + m[0].length;
	}
	if (!list.length || end !== value.length) unsupported('transform');
	return list.join(' ');
}

function attribute(tag: string, name: string, raw: string) {
	const v = raw.trim();
	if (!v || (!geometry[tag]!.includes(name) && !presentation.includes(name))) unsupported(`attribute ${name}`);
	switch (name) {
		case 'xmlns':
			if (v !== namespace) unsupported('namespace');
			return v;
		case 'version':
			if (!['1.0','1.1','2.0'].includes(v)) unsupported('version');
			return v;
		case 'id':
			if (!/^[a-zA-Z_][\w.-]*$/.test(v)) unsupported('id');
			return v;
		case 'preserveAspectRatio':
			if (!/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(v)) unsupported(name);
			return v;
		case 'viewBox': {
			const box = numbers(v);
			if (box.length !== 4 || !(Number(box[2]) > 0 && Number(box[3]) > 0)) unsupported(uiLabel('viewBox dimensions'));
			return box.join(' ');
		}
		case 'points': {
			const points = numbers(v);
			if (points.length < (tag === 'polygon' ? 6 : 4) || points.length % 2) unsupported(uiLabel('point list'));
			return points.join(' ');
		}
		case 'd': return compactPath(v);
		case 'transform': return transform(v);
		case 'stroke-linejoin':
			if (!['miter','round','bevel'].includes(v)) unsupported(name);
			return v;
		case 'stroke-linecap':
			if (!['butt','round','square'].includes(v)) unsupported(name);
			return v;
		case 'fill-rule':
			if (!['evenodd','nonzero'].includes(v)) unsupported(name);
			return v;
		case 'fill':
		case 'stroke':
		case 'color': {
			if (v === 'none' || v === 'currentColor') return v;
			if (!/^(?:#[a-f0-9]{3,8}|[a-z]+|rgba?\([\d., %]+\))$/i.test(v) || !CSS.supports('color', v))
				unsupported(uiLabel('paint other than a solid colour'));
			return v.toLowerCase().replace(/^#(.)\1(.)\2(.)\3$/, '#$1$2$3');
		}
		default: {
			const px = v.endsWith('px') && !name.includes('opacity') && name !== 'stroke-miterlimit';
			const values = numbers(px ? v.slice(0,-2) : v);
			const n = Number(values[0]);
			if (values.length !== 1 || (n < 0 && !/^(?:c?[xy]|[xy][12])$/.test(name)) ||
				(name.includes('opacity') && n > 1) || (name === 'stroke-miterlimit' && n < 1))
				unsupported(`value for ${name}`);
			return values[0]! + (px ? 'px' : '');
		}
	}
}

/** A deliberately small SVG dialect. Never insert parsed nodes or HTML into the page. */
export function optimiseGeometry(text: string) {
	const bytes = new TextEncoder().encode(text).length;
	if (!bytes || bytes > svgBytes) throw new ToolError('Use a non-empty UTF-8 SVG up to 512 KB.');
	const body = text.replace(/^<\?xml\s+version=(?:"1\.0"|'1\.0')(?:\s+encoding=(?:"utf-8"|'utf-8'))?(?:\s+standalone=(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>/i,'');
	if (/<\?|<!(?!--)|&|\0/.test(body)) unsupported(uiLabel('declarations, entities or processing instructions'));
	const root = parseXml(text).documentElement;
	if (!root || root.tagName !== 'svg' || root.namespaceURI !== namespace)
		unsupported(uiLabel('expected well-formed XML with an SVG namespace'));
	let count = 0;
	let shapes = 0;
	function visit(node: Element, depth: number): string {
		const tag = node.tagName;
		if (node.namespaceURI !== namespace || !Object.hasOwn(geometry,tag) || (depth && tag === 'svg'))
			unsupported(`element ${tag}`);
		if (depth > 32 || ++count > 4096) unsupported(uiLabel('too many nested elements'));
		const group = tag === 'g' || tag === 'svg';
		if (!group) shapes++;
		if (tag === 'path' && !node.hasAttribute('d')) unsupported(uiLabel('missing path data'));
		if ((tag === 'polygon' || tag === 'polyline') && !node.hasAttribute('points')) unsupported(uiLabel('missing point list'));
		const attrs = Array.from(node.attributes, a => ` ${a.name}="${attribute(tag,a.name,a.value)}"`).join('');
		let content = '';
		for (const child of node.childNodes) {
			if (child.nodeType === Node.COMMENT_NODE || (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim())) continue;
			if (!group || !(child instanceof Element)) unsupported(uiLabel('non-geometric content'));
			content += visit(child, depth+1);
		}
		if (tag === 'g' && !attrs) return content;
		return content ? `<${tag}${attrs}>${content}</${tag}>` : `<${tag}${attrs}/>`;
	}
	const output = visit(root, 0);
	if (!shapes) unsupported(uiLabel('no supported shapes'));
	const box = numbers(root.getAttribute('viewBox') ?? '');
	const hasSize = root.hasAttribute('width') && root.hasAttribute('height');
	if (!hasSize && (!box.length || root.hasAttribute('width') || root.hasAttribute('height')))
		unsupported(uiLabel('specify both width and height or a viewBox alone'));
	const width = hasSize ? parseFloat(root.getAttribute('width')!) : Number(box[2]);
	const height = hasSize ? parseFloat(root.getAttribute('height')!) : Number(box[3]);
	if (!(width > 0 && height > 0) || Math.max(width,height) > MAX_SIDE)
		unsupported(`dimensions outside 0–${MAX_SIDE}`);
	const scale = Math.min(1,1200/Math.max(width,height));
	return {
		output, bytes, after:new TextEncoder().encode(output).length, shapes, width, height, hasSize,
		viewBox: box.join(' '), previewWidth:Math.max(1,Math.round(width*scale)), previewHeight:Math.max(1,Math.round(height*scale))
	};
}
