import { ToolError } from '@tiffin/core';

export interface Version {
	major: bigint;
	minor: bigint;
	patch: bigint;
	prerelease: string[];
	build: string;
}

const numeric = /^(0|[1-9]\d*)$/;
const version = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z-]+(?:\.[0-9a-z-]+)*))?(?:\+([0-9a-z-]+(?:\.[0-9a-z-]+)*))?$/i;

export function parseVersion(input: string): Version {
	if (input.length > 256) throw new ToolError('Use at most 256 characters per version.');
	const match = version.exec(input.trim());
	if (!match) throw new ToolError('Use major.minor.patch, optionally followed by -prerelease and +build.');
	const prerelease = match[4]?.split('.') ?? [];
	if ([...match.slice(1, 4), ...prerelease].some((s) => /^0\d+$/.test(s)))
		throw new ToolError('Numeric version and prerelease parts cannot have leading zeros.');
	return {
		major: BigInt(match[1]!),
		minor: BigInt(match[2]!),
		patch: BigInt(match[3]!),
		prerelease,
		build: match[5] ?? ''
	};
}

function core(v: Version) {
	return `${v.major}.${v.minor}.${v.patch}`;
}

export function compareVersions(a: Version, b: Version): number {
	for (const key of ['major', 'minor', 'patch'] as const) {
		if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
	}
	const left = a.prerelease;
	const right = b.prerelease;
	if (!left.length || !right.length) return Number(!left.length) - Number(!right.length);
	for (let i = 0; i < Math.min(left.length, right.length); i++) {
		const x = left[i]!;
		const y = right[i]!;
		if (x === y) continue;
		const nx = numeric.test(x);
		const ny = numeric.test(y);
		if (nx !== ny) return nx ? -1 : 1;
		if (nx) return BigInt(x) < BigInt(y) ? -1 : 1;
		return x < y ? -1 : 1;
	}
	return Math.sign(left.length - right.length);
}

export function increments(v: Version) {
	const { major, minor, patch, prerelease } = v;
	const pre = [...prerelease];
	const last = pre.findLastIndex((part) => numeric.test(part));
	if (last < 0) pre.push('0');
	else pre[last] = String(BigInt(pre[last]!) + 1n);
	const nextPatch = `${major}.${minor}.${patch + 1n}`;
	return {
		Major: prerelease.length && minor === 0n && patch === 0n ? core(v) : `${major + 1n}.0.0`,
		Minor: prerelease.length && patch === 0n ? core(v) : `${major}.${minor + 1n}.0`,
		Patch: prerelease.length ? core(v) : nextPatch,
		Prerelease: `${prerelease.length ? core(v) : nextPatch}-${pre.join('.')}`
	};
}

function unsupported(): never {
	throw new ToolError('Unsupported range. Use versions, comparisons, ^, ~, x, *, a spaced hyphen or ||.');
}

/** A partial version represents the interval up to, but excluding, the next component's first prerelease. */
function bound(input: string) {
	if (input.length > 256) unsupported();
	if (/[-+]/.test(input)) return { value: parseVersion(input), precision: 3 };
	const parts = input.split('.');
	const wildcard = parts.findIndex((p) => /^[xX*]$/.test(p));
	const precision = wildcard < 0 ? parts.length : wildcard;
	if (parts.length > 3 || !parts.every((p, i) => i < precision ? numeric.test(p) : /^[xX*]$/.test(p)))
		unsupported();
	const value = parseVersion([...parts.slice(0, precision), ...Array<string>(3 - precision).fill('0')].join('.'));
	return { value, precision };
}

function testTerm(candidate: Version, term: string) {
	const [, op = '', body] = /^([<>]=?|=|\^|~)?(.+)$/.exec(term) ?? [];
	if (!body) unsupported();
	const { value, precision } = bound(body);
	const { major, minor, patch } = value;
	const cmp = compareVersions(candidate, value);
	const explicitPre = value.prerelease.length > 0 && core(candidate) === core(value);
	if (precision === 0) {
		if (op && op !== '=') unsupported();
		return { matches: true, explicitPre };
	}
	let bump = precision;
	if (op === '~') bump = Math.min(precision, 2);
	if (op === '^') bump = Math.min(precision, major ? 1 : minor ? 2 : 3);
	const next: Version = {
		major: bump === 1 ? major + 1n : major,
		minor: bump === 1 ? 0n : bump === 2 ? minor + 1n : minor,
		patch: bump === 3 ? patch + 1n : 0n,
		prerelease: ['0'],
		build: ''
	};
	const belowNext = compareVersions(candidate, next) < 0;
	let matches: boolean;
	switch (op) {
		case '>=': matches = cmp >= 0; break;
		case '<=': matches = precision === 3 ? cmp <= 0 : belowNext; break;
		case '>': matches = precision === 3 ? cmp > 0 : compareVersions(candidate, { ...next, prerelease: [] }) >= 0; break;
		case '<': matches = precision === 3 ? cmp < 0 : compareVersions(candidate, { ...value, prerelease: ['0'] }) < 0; break;
		default: matches = op === '^' || op === '~' || precision < 3 ? cmp >= 0 && belowNext : cmp === 0;
	}
	return { matches, explicitPre };
}

/** Each alternative must opt into prereleases of this exact core. Validate even unused alternatives. */
export function satisfies(candidate: Version, range: string): boolean {
	if (range.length > 1024 || !range.trim()) throw new ToolError('Enter a version range, up to 1,024 characters long.');
	const alternatives = range.split('||').map((group) => {
		const text = group.trim();
		const pair = /^(\S+)\s+-\s+(\S+)$/.exec(text);
		const terms = pair ? [`>=${pair[1]}`, `<=${pair[2]}`] : text.replace(/(^|\s)([<>]=?|=|\^|~)\s+(?=[0-9xX*])/g, '$1$2').split(/\s+/);
		const results = terms.map((term) => testTerm(candidate, term));
		return results.every((r) => r.matches) && (!candidate.prerelease.length || results.some((r) => r.explicitPre));
	});
	return alternatives.some(Boolean);
}
