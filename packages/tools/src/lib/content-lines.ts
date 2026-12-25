/** What contact (.vcf) and calendar (.ics) files share: lines of at most 75 bytes, which go on after a space. */
const encoder = new TextEncoder();

/** Folds a long line, never inside a letter. */
export function foldLine(line: string): string {
	const size = encoder.encode(line).length;
	if (size <= 75) return line;
	// A photo is one very long line, all of it ASCII: every character is a byte.
	if (size === line.length) return [line.slice(0, 75), ...(line.slice(75).match(/[^]{1,74}/g) ?? [])].join('\r\n ');
	const lines: string[] = [];
	let part = '';
	let bytes = 0;
	for (const letter of line) {
		const code = letter.codePointAt(0)!;
		const width = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
		if (bytes + width > 75) {
			lines.push(part);
			part = ' ';
			bytes = 1;
		}
		part += letter;
		bytes += width;
	}
	return [...lines, part].join('\r\n');
}
