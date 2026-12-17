import { ToolError } from '@tiffin/core';
import { significant } from './units';

export type Angle = 'degrees' | 'radians';

function tokensOf(input: string): string[] {
	if (input.length > 512) throw new ToolError('Limit the expression to 512 characters.');
	const text = input.toLowerCase().replaceAll('π', 'pi').replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');
	const token = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|log2|[a-z]+|[()+\-*/^%!,]/y;
	const tokens: string[] = [];
	while (token.lastIndex < text.length) {
		const part = token.exec(text)?.[0];
		if (!part) throw new ToolError('Use numbers, operators and the listed functions only.');
		if (part.trim()) tokens.push(part);
		if (tokens.length > 256) throw new ToolError('Limit the expression to 256 numbers, names and symbols.');
	}
	return tokens;
}

function finite(value: number, nonzero = false): number {
	if (Number.isNaN(value)) throw new ToolError('This operation has no real result for those values.');
	if (!Number.isFinite(value)) throw new ToolError('The number or result is too large or undefined.');
	if (nonzero && value === 0) throw new ToolError('The number or result is too small to represent.');
	return value;
}

function trig(name: string, x: number, angle: Angle): number {
	if (Math.abs(x) > 1e12) throw new ToolError('Use an angle between -1e12 and 1e12.');
	const quarter = angle === 'degrees' ? 90 : Math.PI / 2;
	const turns = x / quarter;
	if (Number.isInteger(turns)) {
		const quadrant = ((turns % 4) + 4) % 4;
		if (name === 'tan' && quadrant % 2) throw new ToolError('Tangent is undefined at this angle.');
		if (name === 'tan') return 0;
		return [0, 1, 0, -1][(quadrant + (name === 'cos' ? 1 : 0)) % 4]!;
	}
	const radians = angle === 'degrees' ? (x % 360) * Math.PI / 180 : x;
	return name === 'sin' ? Math.sin(radians) : name === 'cos' ? Math.cos(radians) : Math.tan(radians);
}

function applyFunction(name: string, x: number, y: number | undefined, angle: Angle): number {
	if (name === 'root') {
		if (y === undefined || !Number.isInteger(y) || y < 1 || y > 1000)
			throw new ToolError('Use root(value, degree) with a whole degree from 1 to 1000.');
		return x < 0 && y % 2 ? -((-x) ** (1 / y)) : x ** (1 / y);
	}
	if (name === 'log' && y !== undefined) {
		if (y <= 0 || y === 1) throw new ToolError('A log base must be positive and different from 1.');
		return Math.log(x) / Math.log(y);
	}
	if (y !== undefined) throw new ToolError('Only root and log accept two arguments.');
	const unit = angle === 'degrees' ? 180 / Math.PI : 1;
	switch (name) {
		case 'sqrt': return Math.sqrt(x);
		case 'cbrt': return Math.cbrt(x);
		case 'abs': return Math.abs(x);
		case 'exp': return Math.exp(x);
		case 'ln': return Math.log(x);
		case 'log': return Math.log10(x);
		case 'log2': return Math.log2(x);
		case 'sin': case 'cos': case 'tan': return trig(name, x, angle);
		case 'asin': return Math.asin(x) * unit;
		case 'acos': return Math.acos(x) * unit;
		case 'atan': return Math.atan(x) * unit;
		default: throw new ToolError('Unknown function. Use a function from the list.');
	}
}

function binary(left: number, op: string, right: number): number {
	switch (op) {
		case '+': return left + right;
		case '-': return left - right;
		case '*': return left * right;
		case '/':
			if (!right) throw new ToolError('Cannot divide by zero.');
			return left / right;
		case '^':
			if (!left && !right) throw new ToolError('Zero to the power of zero is undefined here.');
			return left ** right;
		case 'mod': case '%': {
			if (!right) throw new ToolError('Modulo needs a non-zero divisor.');
			const remainder = left % right;
			return remainder < 0 ? remainder + Math.abs(right) : remainder;
		}
		default: throw new ToolError('Unknown operator.');
	}
}

const precedence = new Map([['+', 1], ['-', 1], ['*', 2], ['/', 2], ['mod', 2], ['%', 2], ['^', 3], ['!', 4]]);

/** Parse only this grammar. Power binds tighter than a leading sign and associates to the right. */
export function scientific(input: string, angle: Angle, precision: number): string {
	if (angle !== 'degrees' && angle !== 'radians') throw new ToolError('Choose degrees or radians.');
	if (!Number.isInteger(precision) || precision < 1 || precision > 15) throw new ToolError('Use 1 to 15 significant digits.');
	const tokens = tokensOf(input);
	let i = 0;
	function close() {
		if (tokens[i++] !== ')') throw new ToolError('Expected a closing parenthesis.');
	}
	function parse(min: number, depth: number): number {
		if (depth > 32) throw new ToolError('Use up to 32 levels of nesting.');
		const token = tokens[i++];
		let value: number;
		if (token === '+' || token === '-') {
			value = (token === '-' ? -1 : 1) * parse(3, depth + 1);
		} else if (token === '(') {
			value = parse(1, depth + 1);
			close();
		} else if (token === 'pi' || token === 'e') {
			value = token === 'pi' ? Math.PI : Math.E;
		} else if (token && /^[\d.]/.test(token)) {
			value = finite(Number(token), /[1-9]/.test(token.split('e')[0]!));
		} else if (token && /^[a-z]/.test(token) && tokens[i] === '(') {
			i++;
			const x = parse(1, depth + 1);
			let y: number | undefined;
			if (tokens[i] === ',') {
				i++;
				y = parse(1, depth + 1);
			}
			close();
			value = finite(applyFunction(token, x, y, angle), token === 'exp');
		} else {
			throw new ToolError('Expected a number, a constant or a function with parentheses.');
		}
		while (i < tokens.length) {
			const op = tokens[i]!;
			const priority = precedence.get(op);
			if (!priority || priority < min) break;
			i++;
			if (op === '!') {
				if (!Number.isInteger(value) || value < 0 || value > 170)
					throw new ToolError('Factorial needs a whole number from 0 to 170.');
				if (tokens[i] === '!') throw new ToolError('Use parentheses for a second factorial.');
				let product = 1;
				for (let k = 2; k <= value; k++) product *= k;
				value = product;
			} else {
				const right = parse(op === '^' ? priority : priority + 1, depth + 1);
				const nonzero = value !== 0 && right !== 0 && (op === '*' || op === '/' || op === '^');
				value = finite(binary(value, op, right), nonzero);
			}
		}
		return value;
	}
	const value = parse(1, 0);
	if (i !== tokens.length) throw new ToolError('Check parentheses and put an operator between values.');
	return String(finite(significant(value, precision)));
}
