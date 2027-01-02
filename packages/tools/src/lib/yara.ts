/** YARA rules, checked and run with YARA-X, the engine that VirusTotal made to follow YARA. */
import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import type { Compiler, Rules, Scanner } from '@virustotal/yara-x';
import { hexByte } from './hex-text';
import { csvField } from './money';

/** The part of the package that's used. Its WebAssembly has to be started first. */
export interface Yara {
	Compiler: new () => Compiler;
}

let engine: Promise<Yara> | undefined;

/** YARA-X (WebAssembly), loaded once from /vendor/yara-x/ when rules are first checked. */
export function loadYara(assetUrl: (path: string) => string): Promise<Yara> {
	engine ??= (async () => {
		const [yara, wasm] = await Promise.all([
			import(/* @vite-ignore */ assetUrl('/vendor/yara-x/yara-x.mjs')) as Promise<typeof import('@virustotal/yara-x')>,
			fetch(assetUrl('/vendor/yara-x/yara-x.wasm'))
		]);
		if (!wasm.ok) throw new ToolError("Couldn't load the YARA engine.", 'Connect to the internet once; after that it works offline.');
		await yara.default({ module_or_path: await wasm.arrayBuffer() });
		return yara;
	})();
	engine.catch(() => (engine = undefined));
	return engine;
}

export interface Problem {
	severity: 'error' | 'warning';
	/** Both start at 1. 0 when it isn't about a place. */
	line: number;
	column: number;
	/** How many letters it's about. */
	length: number;
	message: string;
	/** What exactly is wrong there, and how to put it right. In the compiler's own words. */
	note: string;
}

/** What the compiler writes: what's wrong, where, the line with marks under it, and sometimes notes. */
export function readProblem(text: string): Problem {
	const [, severity, message = text] = /^(error|warning)(?:\[[^\]]*\])?: (.*)/.exec(text) ?? [];
	const [, line = 0, column = 0] = /-->[^\n]*?:(\d+):(\d+)/.exec(text) ?? [];
	const marks = text.matchAll(/^ *\|[ |]*[\^-]+ +(\S.*)$/gm);
	const [, letters = ''] = /^ *\| *(\^+|-+)/m.exec(text) ?? [];
	const notes = text.matchAll(/^ *= (?:note|help): (.*)$/gm);
	return {
		severity: severity === 'warning' ? 'warning' : 'error',
		line: Number(line),
		column: Number(column),
		length: letters.length,
		message,
		note: [...new Set([...marks, ...notes].map(([, words]) => words))].join('. ')
	};
}

export interface Place {
	at: number;
	length: number;
	/** The first bytes of it. */
	bytes: Uint8Array;
}
export interface Matched {
	rule: string;
	tags: string[];
	meta: [name: string, value: string][];
	patterns: {
		id: string;
		places: Place[];
		/** There are more than these. */
		more: boolean;
	}[];
}

/** This many places of each pattern are listed, with this many bytes of each. */
export const PLACES_MOST = 100;
const BYTES = 24;

/** What a scan gives, as its documentation has it. The types only say `any`. */
interface Result {
	matches: {
		identifier: string;
		isPrivate: boolean;
		tags: string[];
		metadata: { identifier: string; value: unknown }[];
		patterns: { identifier: string; isPrivate: boolean; matches: { offset: number; length: number }[] }[];
	}[];
}

/** Values that conditions can use, by the names that other YARA programs give them. */
const GLOBALS = ['filename', 'filepath', 'extension'] as const;

/** Rules that are ready to run. They're outside of JavaScript's memory, so they have to be freed. */
export class RuleSet {
	private readonly scanner: Scanner;
	private readonly used: (typeof GLOBALS)[number][];

	constructor(private readonly rules: Rules, source: string) {
		// Setting one takes longer than scanning a small file.
		this.used = GLOBALS.filter((name) => source.includes(name));
		this.scanner = rules.scanner();
		this.scanner.setMaxMatchesPerPattern(PLACES_MOST + 1);
		// Its time limit does nothing in WebAssembly. Who runs this has to end the worker.
	}

	scan(path: string, bytes: Uint8Array): Matched[] {
		const filename = path.replace(/^.*[\\/]/, '');
		const values = { filename, filepath: path, extension: /.\.([^.]+)$/.exec(filename)?.[1]?.toLowerCase() ?? '' };
		for (const name of this.used) this.scanner.setGlobal(name, values[name]);
		const { matches } = this.scanner.scan(bytes) as Result;
		return matches
			.filter(({ isPrivate }) => !isPrivate)
			.map(({ identifier: rule, tags, metadata, patterns }) => ({
				rule,
				tags,
				meta: metadata.map(({ identifier, value }) => [identifier, String(value)]),
				patterns: patterns
					.filter(({ isPrivate, matches: places }) => !isPrivate && places.length)
					.map(({ identifier: id, matches: places }) => ({
						id,
						more: places.length > PLACES_MOST,
						places: places.slice(0, PLACES_MOST).map(({ offset: at, length }) => ({ at, length, bytes: bytes.slice(at, at + Math.min(length, BYTES)) }))
					}))
			}));
	}

	free(): void {
		this.scanner.free();
		this.rules.free();
	}
}

/** Checks rules. With errors there's nothing to run. */
export function compile({ Compiler }: Yara, source: string): { rules: RuleSet | null; problems: Problem[] } {
	const compiler = new Compiler();
	try {
		for (const name of GLOBALS) compiler.defineGlobal(name, '');
		try {
			compiler.addSource(source);
		} catch {
			// What's wrong is in its list of errors.
		}
		const { errors, warnings } = compiler;
		const problems = [...new Set([...errors, ...warnings])].map(readProblem).sort((a, b) => a.line - b.line || a.column - b.column);
		return { rules: errors.length ? null : new RuleSet(compiler.build(), source), problems };
	} finally {
		compiler.free();
	}
}

/** Bytes as hex, and as the letters they stand for. */
export const showBytes = (bytes: Uint8Array) => ({
	hex: Array.from(bytes, hexByte).join(' '),
	text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).replace(/[\p{C}\uFFFD]/gu, '·')
});

/** What came of one file. */
export interface Checked {
	path: string;
	size: number;
	matches: Matched[];
	/** Why it couldn't be checked. */
	failed?: UiMessage;
}

/** One line for each place, for a match without any, and for a file that couldn't be checked. */
export function matchesCsv(files: Checked[], show: (text: UiMessage) => string): string {
	const rows: (string | number)[][] = [['File', 'Rule', 'Tags', 'Pattern', 'Offset', 'Length', 'Bytes', 'Problem']];
	for (const { path, matches, failed } of files) {
		if (failed) rows.push([path, '', '', '', '', '', '', show(failed)]);
		for (const { rule, tags, patterns } of matches) {
			const places = patterns.flatMap(({ id, places: list }) => list.map(({ at, length, bytes }) => [id, at, length, showBytes(bytes).hex]));
			for (const place of places.length ? places : [['', '', '', '']]) rows.push([path, rule, tags.join(' '), ...place, '']);
		}
	}
	return `${rows.map((row) => row.map((value) => csvField(String(value))).join(',')).join('\r\n')}\r\n`;
}

export const matchesJson = (files: Checked[], show: (text: UiMessage) => string): string =>
	JSON.stringify(
		files.map(({ path: file, size, matches, failed }) => ({
			file,
			size,
			problem: failed && show(failed),
			matches: matches.map(({ rule, tags, meta, patterns }) => ({
				rule,
				tags,
				meta: Object.fromEntries(meta),
				patterns: patterns.map(({ id, more, places }) => ({
					id,
					more: more || undefined,
					places: places.map(({ at: offset, length, bytes }) => ({ offset, length, bytes: showBytes(bytes).hex }))
				}))
			}))
		})),
		null,
		'\t'
	);

/** Rules to learn from. They look for nothing bad. */
export const yaraExamples = [
	{
		title: uiLabel('A PNG picture'),
		source: `rule png_picture : picture {
    meta:
        description = "Starts like a PNG picture"
    strings:
        $start = { 89 50 4E 47 0D 0A 1A 0A }
    condition:
        $start at 0
}
`
	},
	{
		title: uiLabel('Words in a text'),
		source: `rule lunch_menu : text {
    meta:
        description = "Says lunch at least twice, and a price"
    strings:
        $word = "lunch" nocase fullword
        $price = /₹ ?[0-9]{2,4}/
    condition:
        #word >= 2 and $price
}
`
	},
	{
		title: uiLabel('A file with the wrong name'),
		source: `import "math"

// filename, filepath and extension are set for each file.
rule wrong_extension : check {
    meta:
        description = "A picture that is named like something else"
    strings:
        $png = { 89 50 4E 47 0D 0A 1A 0A }
        $jpeg = { FF D8 FF }
    condition:
        ($png at 0 and extension != "png") or
        ($jpeg at 0 and not extension matches /^jpe?g$/)
}

rule looks_packed : check {
    meta:
        description = "Its bytes look like chance, as in compressed or encrypted files"
    condition:
        filesize > 1KB and math.entropy(0, filesize) > 7.5
}
`
	}
];
