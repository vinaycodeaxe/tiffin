const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** XML text or attribute → plain string. */
export function xmlText(s: string): string {
	return s
		.replace(/<[^<>]+>/g, '')
		.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
			if (e[0] !== '#') return ENTITIES[e] ?? m;
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
		})
		.trim();
}

export interface XmlElement {
	/** With its prefix, such as dc:creator. */
	name: string;
	inside: string;
	from: number;
	to: number;
}

/** The elements with this name, whatever their prefix. It goes through the text once, so no file can keep it busy. */
export function elementsOf(xml: string, tagName: string): XmlElement[] {
	const found: XmlElement[] = [];
	const start = new RegExp(`<((?:\\w+:)?${tagName})(?=[\\s/>])[^<>]*>`, 'g');
	for (let tag; (tag = start.exec(xml)); ) {
		const name = tag[1]!;
		const body = start.lastIndex;
		const isEmpty = tag[0].endsWith('/>');
		const close = new RegExp(isEmpty ? '' : `</${name}\\s*>`, 'g');
		close.lastIndex = body;
		const end = close.exec(xml);
		// Then there's none further on, either.
		if (!end) break;
		found.push({ name, inside: xml.slice(body, end.index), from: tag.index, to: close.lastIndex });
		start.lastIndex = close.lastIndex;
	}
	return found;
}

/** The text without these elements, or with others in their place. */
export function replaceElements(xml: string, tagName: string, by: (element: XmlElement) => string = () => ''): string {
	let out = '';
	let from = 0;
	for (const element of elementsOf(xml, tagName)) {
		out += xml.slice(from, element.from) + by(element);
		from = element.to;
	}
	return out + xml.slice(from);
}
