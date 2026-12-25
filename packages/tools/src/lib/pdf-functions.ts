/** PDF functions (types 0, 2, 3 and 4), which describe gradients and how spot colours print. */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFStream, type PDFObject } from '@cantoo/pdf-lib';
import { decodeStream } from './pdf-content';

const n = PDFName.of;

export type PdfFunction = (input: number[]) => number[];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const scale = (value: number, from: number, to: number, low: number, high: number) => (to === from ? low : low + ((value - from) * (high - low)) / (to - from));

export function numbersIn(item: PDFObject | undefined): number[] | undefined {
	return item instanceof PDFArray ? item.asArray().map((_, i) => (item.lookup(i) instanceof PDFNumber ? (item.lookup(i) as PDFNumber).asNumber() : 0)) : undefined;
}

const within = (values: number[], ranges: number[] | undefined) => (ranges ? values.map((v, i) => clamp(v, ranges[i * 2] ?? v, ranges[i * 2 + 1] ?? v)) : values);

/**
 * Throws for anything it can't evaluate exactly, now or when the function it returns is used. The messages are for
 * developers: callers keep the original colours instead of showing them.
 */
export function pdfFunction(item: PDFObject | undefined, depth = 0): PdfFunction {
	if (depth > 16) throw new Error('Functions nested too deeply');
	if (item === n('Identity')) return (input) => input;
	if (item instanceof PDFArray) {
		const parts = item.asArray().map((_, i) => pdfFunction(item.lookup(i), depth + 1));
		return (input) => parts.flatMap((part) => part(input));
	}
	const dict = item instanceof PDFStream ? item.dict : item;
	if (!(dict instanceof PDFDict)) throw new Error('Not a function');
	const type = dict.lookup(n('FunctionType'), PDFNumber).asNumber();
	const domain = numbersIn(dict.lookup(n('Domain'))) ?? [0, 1];
	const range = numbersIn(dict.lookup(n('Range')));
	const make = { 0: sampled, 2: exponential, 3: stitched, 4: calculator }[type];
	if (!make) throw new Error('Unknown function type');
	const run = make(item!, dict, domain, range, depth);
	return (input) => within(run(within(input, domain)), range);
}

type Maker = (item: PDFObject, dict: PDFDict, domain: number[], range: number[] | undefined, depth: number) => PdfFunction;

const exponential: Maker = (_item, dict) => {
	const from = numbersIn(dict.lookup(n('C0'))) ?? [0];
	const to = numbersIn(dict.lookup(n('C1'))) ?? [1];
	const power = dict.lookup(n('N'), PDFNumber).asNumber();
	return ([x = 0]) => {
		const t = power === 1 ? x : x ** power;
		return from.map((v, i) => v + t * ((to[i] ?? v) - v));
	};
};

const stitched: Maker = (_item, dict, domain, _range, depth) => {
	const list = dict.lookup(n('Functions'), PDFArray);
	const parts = list.asArray().map((_, i) => pdfFunction(list.lookup(i), depth + 1));
	const bounds = numbersIn(dict.lookup(n('Bounds'))) ?? [];
	const encode = numbersIn(dict.lookup(n('Encode'))) ?? [];
	if (!parts.length) throw new Error('No functions to join');
	return ([x = 0]) => {
		let k = bounds.findIndex((bound) => x < bound);
		if (k < 0) k = parts.length - 1;
		const from = k ? bounds[k - 1]! : (domain[0] ?? 0);
		const to = bounds[k] ?? domain[1] ?? 1;
		return parts[k]!([scale(x, from, to, encode[k * 2] ?? 0, encode[k * 2 + 1] ?? 1)]);
	};
};

const sampled: Maker = (item, dict, domain, range) => {
	const decoded = item instanceof PDFStream ? decodeStream(item) : null;
	const size = numbersIn(dict.lookup(n('Size')));
	const bits = dict.lookup(n('BitsPerSample'), PDFNumber).asNumber();
	if (!decoded?.whole || !size || !range || size.length > 6 || ![1, 2, 4, 8, 12, 16, 24, 32].includes(bits)) throw new Error('Unreadable samples');
	const outputs = range.length / 2;
	const encode = numbersIn(dict.lookup(n('Encode'))) ?? size.flatMap((s) => [0, s - 1]);
	const decode = numbersIn(dict.lookup(n('Decode'))) ?? range;
	const { bytes } = decoded;
	const top = 2 ** bits - 1;
	const sample = (index: number) => {
		let value = 0;
		let at = index * bits;
		for (let left = bits; left > 0; ) {
			const take = Math.min(left, 8 - (at & 7));
			value = value * 2 ** take + (((bytes[at >> 3] ?? 0) >> (8 - (at & 7) - take)) & ((1 << take) - 1));
			at += take;
			left -= take;
		}
		return value;
	};
	return (input) => {
		const place = size.map((s, i) => clamp(scale(input[i] ?? 0, domain[i * 2] ?? 0, domain[i * 2 + 1] ?? 1, encode[i * 2]!, encode[i * 2 + 1]!), 0, s - 1));
		const out: number[] = new Array<number>(outputs).fill(0);
		// Blend the corners of the cell the input falls in.
		for (let corner = 0; corner < 1 << size.length; corner++) {
			let weight = 1;
			let index = 0;
			let step = 1;
			for (let i = 0; i < size.length; i++) {
				const low = Math.floor(place[i]!);
				const part = place[i]! - low;
				const high = (corner >> i) & 1;
				weight *= high ? part : 1 - part;
				index += Math.min(low + high, size[i]! - 1) * step;
				step *= size[i]!;
			}
			if (weight) for (let k = 0; k < outputs; k++) out[k]! += weight * sample(index * outputs + k);
		}
		return out.map((v, k) => scale(v, 0, top, decode[k * 2]!, decode[k * 2 + 1]!));
	};
};

type Program = (number | string | Program)[];

const calculator: Maker = (item, _dict, _domain, range) => {
	const decoded = item instanceof PDFStream ? decodeStream(item) : null;
	if (!decoded || !range || decoded.bytes.length > 100_000) throw new Error('Unreadable program');
	const words = new TextDecoder('latin1').decode(decoded.bytes).replace(/%[^\r\n]*/g, ' ').match(/[{}]|[^\s{}]+/g) ?? [];
	let at = 0;
	const block = (): Program => {
		if (words[at++] !== '{') throw new Error('Expected a program');
		const out: Program = [];
		while (words[at] !== '}') {
			const word = words[at];
			if (word === undefined) throw new Error('Unfinished program');
			if (word === '{') {
				out.push(block());
				continue;
			}
			out.push(Number.isNaN(Number(word)) ? word : Number(word));
			at++;
		}
		at++;
		return out;
	};
	const program = block();
	return (input) => run(program, [...input]).slice(-range.length / 2).map(Number);
};

const DEGREES = 180 / Math.PI;

const UNARY: Record<string, (a: number) => number | boolean> = {
	abs: Math.abs, neg: (a) => -a, ceiling: Math.ceil, floor: Math.floor, round: Math.round, truncate: Math.trunc, sqrt: Math.sqrt,
	sin: (a) => Math.sin(a / DEGREES), cos: (a) => Math.cos(a / DEGREES), ln: Math.log, log: Math.log10, cvi: Math.trunc, cvr: (a) => a
};
const BINARY: Record<string, (a: number, b: number) => number | boolean> = {
	add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => (b ? a / b : 0), idiv: (a, b) => (b ? Math.trunc(a / b) : 0),
	mod: (a, b) => (b ? a % b : 0), exp: (a, b) => a ** b, atan: (a, b) => (Math.atan2(a, b) * DEGREES + 360) % 360,
	bitshift: (a, b) => (b > 0 ? a << b : a >> -b), eq: (a, b) => a === b, ne: (a, b) => a !== b, gt: (a, b) => a > b, ge: (a, b) => a >= b, lt: (a, b) => a < b, le: (a, b) => a <= b
};

function run(program: Program, stack: (number | boolean)[]): (number | boolean)[] {
	const pop = () => {
		const value = stack.pop();
		if (value === undefined) throw new Error('Stack underflow');
		return value;
	};
	for (const [i, step] of program.entries()) {
		// The format allows 100. `copy` can double what is there, so a few steps could fill the memory.
		if (stack.length > 1000) throw new Error('Stack overflow');
		if (typeof step === 'number') stack.push(step);
		else if (typeof step !== 'string') continue;
		else if (UNARY[step]) stack.push(UNARY[step](Number(pop())));
		else if (BINARY[step]) {
			const b = Number(pop());
			stack.push(BINARY[step](Number(pop()), b));
		} else if (step === 'and' || step === 'or' || step === 'xor') {
			const b = pop();
			const a = pop();
			const bitwise = step === 'and' ? Number(a) & Number(b) : step === 'or' ? Number(a) | Number(b) : Number(a) ^ Number(b);
			stack.push(typeof a === 'boolean' ? !!bitwise : bitwise);
		} else if (step === 'not') {
			const a = pop();
			stack.push(typeof a === 'boolean' ? !a : ~a);
		} else if (step === 'true' || step === 'false') stack.push(step === 'true');
		else if (step === 'pop') pop();
		else if (step === 'dup') stack.push(stack.at(-1) ?? 0);
		else if (step === 'exch') {
			const b = pop();
			const a = pop();
			stack.push(b, a);
		} else if (step === 'copy') {
			const count = Number(pop());
			if (count > 0) stack.push(...stack.slice(-count));
		} else if (step === 'index') stack.push(stack.at(-1 - Number(pop())) ?? 0);
		else if (step === 'roll') {
			const by = Number(pop());
			const count = Number(pop());
			if (count > 0 && count <= stack.length) {
				const part = stack.splice(-count);
				const shift = ((by % count) + count) % count;
				stack.push(...part.slice(count - shift), ...part.slice(0, count - shift));
			}
		} else if (step === 'if') {
			if (pop()) run(program[i - 1] as Program, stack);
		} else if (step === 'ifelse') run(program[pop() ? i - 2 : i - 1] as Program, stack);
		else throw new Error(`Unknown operator ${step}`);
	}
	return stack;
}
