/** Infer types from JSON samples and print them as TypeScript, Zod, JSON Schema, Go, Python, Rust, Kotlin, Swift or C#. */

type StrFormat = 'date-time' | 'date' | 'email' | 'uri' | 'uuid';

type Shape =
	| { k: 'null' }
	| { k: 'bool' }
	| { k: 'int' }
	| { k: 'float' }
	| { k: 'string'; format: StrFormat | null }
	| { k: 'array'; items: Shape | null }
	| { k: 'object'; fields: Map<string, { shape: Shape; seen: number }>; count: number }
	| { k: 'union'; options: Shape[] };

function formatOf(s: string): StrFormat | null {
	if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.test(s)) return 'date-time';
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'date';
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return 'uuid';
	if (/^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/.test(s)) return 'email';
	if (/^https?:\/\/\S+$/i.test(s)) return 'uri';
	return null;
}

function infer(v: unknown): Shape {
	if (v === null) return { k: 'null' };
	if (typeof v === 'boolean') return { k: 'bool' };
	if (typeof v === 'number') return Number.isInteger(v) ? { k: 'int' } : { k: 'float' };
	if (typeof v === 'string') return { k: 'string', format: formatOf(v) };
	if (Array.isArray(v)) return { k: 'array', items: v.length ? v.map(infer).reduce(merge) : null };
	const fields = new Map<string, { shape: Shape; seen: number }>();
	for (const [key, val] of Object.entries(v as Record<string, unknown>)) fields.set(key, { shape: infer(val), seen: 1 });
	return { k: 'object', fields, count: 1 };
}

const group = (s: Shape) => (s.k === 'int' || s.k === 'float' ? 'number' : s.k);

function merge(a: Shape, b: Shape): Shape {
	if (a.k === 'union' || b.k === 'union' || group(a) !== group(b)) {
		const all = [...(a.k === 'union' ? a.options : [a]), ...(b.k === 'union' ? b.options : [b])];
		const byGroup = new Map<string, Shape>();
		for (const s of all) {
			const g = group(s);
			const ex = byGroup.get(g);
			byGroup.set(g, ex ? merge(ex, s) : s);
		}
		const options = [...byGroup.values()];
		return options.length === 1 ? options[0]! : { k: 'union', options };
	}
	switch (a.k) {
		case 'int':
		case 'float':
			return a.k === 'int' && b.k === 'int' ? a : { k: 'float' };
		case 'string':
			return { k: 'string', format: a.format === (b as typeof a).format ? a.format : null };
		case 'array': {
			const bi = (b as typeof a).items;
			return { k: 'array', items: a.items && bi ? merge(a.items, bi) : (a.items ?? bi) };
		}
		case 'object': {
			const bo = b as typeof a;
			const fields = new Map(a.fields);
			for (const [key, f] of bo.fields) {
				const ex = fields.get(key);
				fields.set(key, ex ? { shape: merge(ex.shape, f.shape), seen: ex.seen + f.seen } : f);
			}
			return { k: 'object', fields, count: a.count + bo.count };
		}
		default:
			return a;
	}
}

// ── Model with named object types ─────────────────────────────────

export type Ref =
	| { t: 'string'; format: StrFormat | null }
	| { t: 'int' }
	| { t: 'float' }
	| { t: 'bool' }
	| { t: 'null' }
	| { t: 'any' }
	| { t: 'array'; of: Ref }
	| { t: 'object'; name: string }
	| { t: 'union'; of: Ref[] };

export interface Field {
	key: string;
	ref: Ref;
	optional: boolean;
}

export interface Def {
	name: string;
	fields: Field[];
}

export interface Model {
	rootName: string;
	root: Ref;
	/** Dependencies first; the root object (if any) is last. */
	defs: Def[];
}

/** Split identifiers on case changes and separators: "userID_v2-list" → ["user", "ID", "v2", "list"]. */
export function words(s: string): string[] {
	return s
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean);
}

export function pascal(s: string): string {
	const out = words(s)
		.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
		.join('');
	return !out ? 'Item' : /^\d/.test(out) ? `T${out}` : out;
}

export const camel = (s: string) => {
	const p = pascal(s);
	return p[0]!.toLowerCase() + p.slice(1);
};

export function snake(s: string): string {
	const out = words(s)
		.map((w) => w.toLowerCase())
		.join('_');
	return !out ? 'field' : /^\d/.test(out) ? `f_${out}` : out;
}

function singular(name: string): string {
	if (/ies$/i.test(name)) return name.replace(/ies$/i, 'y');
	if (/uses$/i.test(name)) return name.slice(0, -2);
	if (/(ss|us|is)$/i.test(name)) return name;
	if (/(xes|ches|shes|sses)$/i.test(name)) return name.replace(/es$/i, '');
	if (/s$/i.test(name) && name.length > 3) return name.slice(0, -1);
	return `${name}Item`;
}

function buildModel(shape: Shape, rootName: string): Model {
	const defs: Def[] = [];
	const rootPascal = pascal(rootName);
	// The root name is reserved so nested types never take it.
	const used = new Set<string>([rootPascal]);
	const bySig = new Map<string, string>();
	const unique = (n: string) => {
		let name = n;
		for (let i = 2; used.has(name); i++) name = `${n}${i}`;
		used.add(name);
		return name;
	};
	const sig = (r: Ref): string => (r.t === 'object' ? `#${r.name}` : r.t === 'array' ? `[${sig(r.of)}]` : r.t === 'union' ? `(${r.of.map(sig).join('|')})` : r.t);
	const toRef = (s: Shape | null, hint: string, force?: string): Ref => {
		if (!s) return { t: 'any' };
		switch (s.k) {
			case 'string':
				return { t: 'string', format: s.format };
			case 'int':
			case 'float':
			case 'bool':
			case 'null':
				return { t: s.k };
			case 'array':
				return { t: 'array', of: toRef(s.items, singular(hint)) };
			case 'union':
				// Keep null last: "string | null" reads better than "null | string".
				return { t: 'union', of: s.options.map((o) => toRef(o, hint)).sort((a, b) => Number(a.t === 'null') - Number(b.t === 'null')) };
			case 'object': {
				const fields: Field[] = [...s.fields].map(([key, f]) => ({ key, ref: toRef(f.shape, pascal(key)), optional: f.seen < s.count }));
				// Objects with identical fields share one type (e.g. billing and shipping addresses).
				const signature = fields.map((f) => `${f.key}${f.optional ? '?' : ''}:${sig(f.ref)}`).join(',');
				const existing = force ? undefined : bySig.get(signature);
				if (existing) return { t: 'object', name: existing };
				const name = force ?? unique(pascal(hint));
				if (!bySig.has(signature)) bySig.set(signature, name);
				defs.push({ name, fields });
				return { t: 'object', name };
			}
		}
	};
	let root: Ref;
	if (shape.k === 'object') root = toRef(shape, rootPascal, rootPascal);
	else if (shape.k === 'array') root = { t: 'array', of: toRef(shape.items, `${rootPascal}Item`) };
	else root = toRef(shape, rootPascal);
	return { rootName: rootPascal, root, defs };
}

export interface InferResult {
	model: Model;
	samples: number;
}

/** Parse JSON (or JSON Lines: one sample per line) and infer a model. Throws SyntaxError on bad JSON. */
export function inferModel(text: string, rootName = 'Root'): InferResult {
	let samples: unknown[];
	try {
		samples = [JSON.parse(text)];
	} catch (e) {
		const lines = text.split(/\r?\n/).filter((l) => l.trim());
		if (lines.length < 2) throw e;
		try {
			samples = lines.map((l) => JSON.parse(l) as unknown);
		} catch {
			throw e;
		}
		const shape = { k: 'array' as const, items: samples.map(infer).reduce(merge) };
		return { model: buildModel(shape, rootName), samples: samples.length };
	}
	return { model: buildModel(infer(samples[0]), rootName), samples: 1 };
}

// ── Printers ─────────────────────────────────────────────────────

const nullable = (r: Ref) => r.t === 'union' && r.of.some((x) => x.t === 'null');
const withoutNull = (r: Ref): Ref => {
	if (r.t !== 'union') return r;
	const rest = r.of.filter((x) => x.t !== 'null');
	return rest.length === 0 ? { t: 'null' } : rest.length === 1 ? rest[0]! : { t: 'union', of: rest };
};
/** A non-null union of several kinds: languages without unions use their "any JSON" type. */
const mixed = (r: Ref) => r.t === 'union' || r.t === 'any' || r.t === 'null';

const rootLast = (m: Model) => m.defs;
const rootFirst = (m: Model) => [...m.defs].reverse();

export interface PrintOptions {
	/** TypeScript only. */
	style?: 'interface' | 'type';
}

// TypeScript
function ts(m: Model, o: PrintOptions): string {
	const ref = (r: Ref): string => {
		switch (r.t) {
			case 'string':
				return 'string';
			case 'int':
			case 'float':
				return 'number';
			case 'bool':
				return 'boolean';
			case 'null':
				return 'null';
			case 'any':
				return 'unknown';
			case 'object':
				return r.name;
			case 'array': {
				const inner = ref(r.of);
				return r.of.t === 'union' ? `(${inner})[]` : `${inner}[]`;
			}
			case 'union':
				return r.of.map(ref).join(' | ');
		}
	};
	const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
	const blocks = rootFirst(m).map((d) => {
		const body = d.fields.map((f) => `\t${key(f.key)}${f.optional ? '?' : ''}: ${ref(f.ref)};`).join('\n');
		return o.style === 'type' ? `export type ${d.name} = {\n${body}\n};` : `export interface ${d.name} {\n${body}\n}`;
	});
	if (m.root.t !== 'object') blocks.unshift(`export type ${m.rootName} = ${ref(m.root)};`);
	return blocks.join('\n\n') + '\n';
}

// Zod
function zod(m: Model): string {
	const ref = (r: Ref): string => {
		switch (r.t) {
			case 'string':
				return 'z.string()';
			case 'int':
				return 'z.number().int()';
			case 'float':
				return 'z.number()';
			case 'bool':
				return 'z.boolean()';
			case 'null':
				return 'z.null()';
			case 'any':
				return 'z.unknown()';
			case 'object':
				return `${r.name}Schema`;
			case 'array':
				return `z.array(${ref(r.of)})`;
			case 'union': {
				const base = withoutNull(r);
				const inner = base.t === 'union' ? `z.union([${base.of.map(ref).join(', ')}])` : ref(base);
				return nullable(r) && base.t !== 'null' ? `${inner}.nullable()` : inner;
			}
		}
	};
	const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
	const blocks = rootLast(m).map(
		(d) =>
			`export const ${d.name}Schema = z.object({\n${d.fields.map((f) => `\t${key(f.key)}: ${ref(f.ref)}${f.optional ? '.optional()' : ''},`).join('\n')}\n});\nexport type ${d.name} = z.infer<typeof ${d.name}Schema>;`
	);
	if (m.root.t !== 'object') blocks.push(`export const ${m.rootName}Schema = ${ref(m.root)};\nexport type ${m.rootName} = z.infer<typeof ${m.rootName}Schema>;`);
	return `import { z } from 'zod';\n\n${blocks.join('\n\n')}\n`;
}

// JSON Schema (2020-12)
function jsonSchema(m: Model): string {
	type S = Record<string, unknown>;
	const ref = (r: Ref): S => {
		switch (r.t) {
			case 'string':
				return r.format ? { type: 'string', format: r.format } : { type: 'string' };
			case 'int':
				return { type: 'integer' };
			case 'float':
				return { type: 'number' };
			case 'bool':
				return { type: 'boolean' };
			case 'null':
				return { type: 'null' };
			case 'any':
				return {};
			case 'object':
				return { $ref: `#/$defs/${r.name}` };
			case 'array':
				return { type: 'array', items: ref(r.of) };
			case 'union': {
				const parts = r.of.map(ref);
				const simple = parts.every((p) => Object.keys(p).length === 1 && typeof p.type === 'string');
				return simple ? { type: parts.map((p) => p.type) } : { anyOf: parts };
			}
		}
	};
	const def = (d: Def): S => {
		const required = d.fields.filter((f) => !f.optional).map((f) => f.key);
		return { type: 'object', properties: Object.fromEntries(d.fields.map((f) => [f.key, ref(f.ref)])), ...(required.length ? { required } : {}) };
	};
	const rootDef = m.root.t === 'object' ? m.defs.find((d) => d.name === (m.root as { name: string }).name) : undefined;
	const others = m.defs.filter((d) => d !== rootDef);
	const schema: S = {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: m.rootName,
		...(rootDef ? def(rootDef) : ref(m.root)),
		...(others.length ? { $defs: Object.fromEntries(others.map((d) => [d.name, def(d)])) } : {})
	};
	return JSON.stringify(schema, null, 2) + '\n';
}

// Go
const GO_INITIALISMS = new Set(['ID', 'URL', 'URI', 'API', 'HTTP', 'HTTPS', 'JSON', 'XML', 'HTML', 'CSS', 'SQL', 'UUID', 'IP', 'CPU', 'UI', 'UTC', 'GST', 'PDF', 'TTL']);
function goName(key: string): string {
	const out = words(key)
		.map((w) => (GO_INITIALISMS.has(w.toUpperCase()) ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
		.join('');
	return !out ? 'Field' : /^\d/.test(out) ? `F${out}` : out;
}
function go(m: Model): string {
	const ref = (r: Ref, optional: boolean): string => {
		const base = withoutNull(r);
		const ptr = (optional || nullable(r)) && !['array', 'any', 'union', 'null'].includes(base.t) ? '*' : '';
		switch (base.t) {
			case 'string':
				return `${ptr}string`;
			case 'int':
				return `${ptr}int64`;
			case 'float':
				return `${ptr}float64`;
			case 'bool':
				return `${ptr}bool`;
			case 'object':
				return `${ptr}${base.name}`;
			case 'array':
				return `[]${ref(base.of, false)}`;
			default:
				return 'any';
		}
	};
	const blocks = rootFirst(m).map((d) => {
		const seen = new Set<string>();
		const rows = d.fields.map((f) => {
			let name = goName(f.key);
			for (let i = 2; seen.has(name); i++) name = `${goName(f.key)}${i}`;
			seen.add(name);
			const tag = `json:${JSON.stringify(f.key + (f.optional ? ',omitempty' : ''))}`;
			return [name, ref(f.ref, f.optional), tag.includes('`') ? JSON.stringify(tag) : `\`${tag}\``];
		});
		const w0 = Math.max(0, ...rows.map((r) => r[0]!.length));
		const w1 = Math.max(0, ...rows.map((r) => r[1]!.length));
		return `type ${d.name} struct {\n${rows.map(([a, b, c]) => `\t${a!.padEnd(w0)} ${b!.padEnd(w1)} ${c}`).join('\n')}\n}`;
	});
	if (m.root.t !== 'object') blocks.unshift(`type ${m.rootName} ${ref(m.root, false)}`);
	return blocks.join('\n\n') + '\n';
}

// Python (Pydantic v2)
const PY_KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case type'.split(' '));
function python(m: Model): string {
	const used = new Set<string>();
	const ref = (r: Ref): string => {
		switch (r.t) {
			case 'string':
				return 'str';
			case 'int':
				return 'int';
			case 'float':
				return 'float';
			case 'bool':
				return 'bool';
			case 'null':
				return 'None';
			case 'any':
				used.add('Any');
				return 'Any';
			case 'object':
				return r.name;
			case 'array':
				return `list[${ref(r.of)}]`;
			case 'union': {
				const base = withoutNull(r);
				let inner: string;
				if (base.t === 'union') {
					used.add('Union');
					inner = `Union[${base.of.map(ref).join(', ')}]`;
				} else inner = ref(base);
				if (!nullable(r) || base.t === 'null') return inner;
				used.add('Optional');
				return `Optional[${inner}]`;
			}
		}
	};
	let aliases = false;
	const blocks = rootLast(m).map((d) => {
		const names = new Set<string>();
		const rows = d.fields.map((f) => {
			let name = snake(f.key);
			if (PY_KEYWORDS.has(name)) name = `${name}_`;
			for (let i = 2; names.has(name); i++) name = `${snake(f.key)}_${i}`;
			names.add(name);
			let type = ref(f.ref);
			if (f.optional && !type.startsWith('Optional[')) {
				used.add('Optional');
				type = `Optional[${type}]`;
			}
			const alias = name !== f.key;
			if (alias) aliases = true;
			const value = f.optional ? (alias ? ` = Field(default=None, alias=${JSON.stringify(f.key)})` : ' = None') : alias ? ` = Field(alias=${JSON.stringify(f.key)})` : '';
			return `    ${name}: ${type}${value}`;
		});
		return `class ${d.name}(BaseModel):\n${rows.length ? rows.join('\n') : '    pass'}`;
	});
	const rootModel = m.root.t !== 'object';
	if (rootModel) blocks.push(`class ${m.rootName}(RootModel[${ref(m.root)}]):\n    pass`);
	const typing = [...used].sort();
	const pyd = ['BaseModel', ...(aliases ? ['Field'] : []), ...(rootModel ? ['RootModel'] : [])];
	const head = ['from __future__ import annotations', '', ...(typing.length ? [`from typing import ${typing.join(', ')}`, ''] : []), `from pydantic import ${pyd.join(', ')}`];
	return `${head.join('\n')}\n\n\n${blocks.join('\n\n\n')}\n`;
}

// Rust (serde)
const RUST_KEYWORDS = new Set('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return static struct super trait true type unsafe use where while abstract become box do final macro override priv typeof unsized virtual yield try'.split(' '));
function rust(m: Model): string {
	let value = false;
	const ref = (r: Ref): string => {
		const base = withoutNull(r);
		const inner = (() => {
			switch (base.t) {
				case 'string':
					return 'String';
				case 'int':
					return 'i64';
				case 'float':
					return 'f64';
				case 'bool':
					return 'bool';
				case 'object':
					return base.name;
				case 'array':
					return `Vec<${ref(base.of)}>`;
				default:
					value = true;
					return 'Value';
			}
		})();
		return nullable(r) && base.t !== 'null' ? `Option<${inner}>` : inner;
	};
	const blocks = rootLast(m).map((d) => {
		const names = new Set<string>();
		const rows = d.fields.map((f) => {
			let name = snake(f.key);
			for (let i = 2; names.has(name); i++) name = `${snake(f.key)}_${i}`;
			names.add(name);
			let type = ref(f.ref);
			const attrs: string[] = [];
			if (name !== f.key) attrs.push(`rename = ${JSON.stringify(f.key)}`);
			if (f.optional) {
				if (!type.startsWith('Option<')) type = `Option<${type}>`;
				attrs.push('default', 'skip_serializing_if = "Option::is_none"');
			}
			const ident = RUST_KEYWORDS.has(name) ? `r#${name}` : name;
			return `${attrs.length ? `    #[serde(${attrs.join(', ')})]\n` : ''}    pub ${ident}: ${type},`;
		});
		return `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${d.name} {\n${rows.join('\n')}\n}`;
	});
	if (m.root.t !== 'object') blocks.push(`pub type ${m.rootName} = ${ref(m.root)};`);
	return `use serde::{Deserialize, Serialize};\n${value ? 'use serde_json::Value;\n' : ''}\n${blocks.join('\n\n')}\n`;
}

// Kotlin (kotlinx.serialization)
const KT_KEYWORDS = new Set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' '));
function kotlin(m: Model): string {
	let json = false;
	let renamed = false;
	const ref = (r: Ref): string => {
		const base = withoutNull(r);
		const inner = (() => {
			switch (base.t) {
				case 'string':
					return 'String';
				case 'int':
					return 'Long';
				case 'float':
					return 'Double';
				case 'bool':
					return 'Boolean';
				case 'object':
					return base.name;
				case 'array':
					return `List<${ref(base.of)}>`;
				default:
					json = true;
					return 'JsonElement';
			}
		})();
		return nullable(r) && base.t !== 'null' ? `${inner}?` : inner;
	};
	const blocks = rootLast(m).map((d) => {
		const names = new Set<string>();
		const rows = d.fields.map((f) => {
			let name = camel(f.key);
			for (let i = 2; names.has(name); i++) name = `${camel(f.key)}${i}`;
			names.add(name);
			let type = ref(f.ref);
			if (f.optional && !type.endsWith('?')) type += '?';
			const ident = KT_KEYWORDS.has(name) ? `\`${name}\`` : name;
			const ann = name !== f.key ? `@SerialName(${JSON.stringify(f.key)}) ` : '';
			if (ann) renamed = true;
			return `    ${ann}val ${ident}: ${type}${f.optional ? ' = null' : ''},`;
		});
		return `@Serializable\ndata class ${d.name}(\n${rows.join('\n')}\n)`;
	});
	if (m.root.t !== 'object') blocks.push(`typealias ${m.rootName} = ${ref(m.root)}`);
	const imports = [...(renamed ? ['kotlinx.serialization.SerialName'] : []), 'kotlinx.serialization.Serializable', ...(json ? ['kotlinx.serialization.json.JsonElement'] : [])];
	return `${imports.map((i) => `import ${i}`).join('\n')}\n\n${blocks.join('\n\n')}\n`;
}

// Swift (Codable)
const SWIFT_KEYWORDS = new Set('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil super self Self throw throws true try Type'.split(' '));
const SWIFT_JSON = `enum JSONValue: Codable {
    case string(String), number(Double), bool(Bool), object([String: JSONValue]), array([JSONValue]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
}`;
function swift(m: Model): string {
	let json = false;
	const ref = (r: Ref): string => {
		const base = withoutNull(r);
		const inner = (() => {
			switch (base.t) {
				case 'string':
					return 'String';
				case 'int':
					return 'Int';
				case 'float':
					return 'Double';
				case 'bool':
					return 'Bool';
				case 'object':
					return base.name;
				case 'array':
					return `[${ref(base.of)}]`;
				default:
					json = true;
					return 'JSONValue';
			}
		})();
		return nullable(r) && base.t !== 'null' ? `${inner}?` : inner;
	};
	const blocks = rootFirst(m).map((d) => {
		const names = new Set<string>();
		const rows = d.fields.map((f) => {
			let name = camel(f.key);
			for (let i = 2; names.has(name); i++) name = `${camel(f.key)}${i}`;
			names.add(name);
			let type = ref(f.ref);
			if (f.optional && !type.endsWith('?')) type += '?';
			return { name, key: f.key, type };
		});
		const ident = (n: string) => (SWIFT_KEYWORDS.has(n) ? `\`${n}\`` : n);
		const props = rows.map((r) => `    let ${ident(r.name)}: ${r.type}`).join('\n');
		const keys = rows.some((r) => r.name !== r.key) ? `\n\n    enum CodingKeys: String, CodingKey {\n${rows.map((r) => `        case ${ident(r.name)}${r.name !== r.key ? ` = ${JSON.stringify(r.key)}` : ''}`).join('\n')}\n    }` : '';
		return `struct ${d.name}: Codable {\n${props}${keys}\n}`;
	});
	if (m.root.t !== 'object') blocks.unshift(`typealias ${m.rootName} = ${ref(m.root)}`);
	if (json) blocks.push(SWIFT_JSON);
	return `import Foundation\n\n${blocks.join('\n\n')}\n`;
}

// C# (System.Text.Json)
function csharp(m: Model): string {
	let element = false;
	const ref = (r: Ref): string => {
		const base = withoutNull(r);
		const inner = (() => {
			switch (base.t) {
				case 'string':
					return 'string';
				case 'int':
					return 'long';
				case 'float':
					return 'double';
				case 'bool':
					return 'bool';
				case 'object':
					return base.name;
				case 'array':
					return `List<${ref(base.of)}>`;
				default:
					element = true;
					return 'JsonElement';
			}
		})();
		return nullable(r) && base.t !== 'null' ? `${inner}?` : inner;
	};
	const blocks = rootFirst(m).map((d) => {
		const names = new Set<string>([d.name]);
		const rows = d.fields.map((f) => {
			let name = pascal(f.key);
			if (names.has(name)) name = `${name}Value`;
			for (let i = 2; names.has(name); i++) name = `${pascal(f.key)}${i}`;
			names.add(name);
			let type = ref(f.ref);
			const optional = f.optional || type.endsWith('?');
			if (optional && !type.endsWith('?')) type += '?';
			return `    [JsonPropertyName(${JSON.stringify(f.key)})]\n    public ${optional ? '' : 'required '}${type} ${name} { get; set; }`;
		});
		return `public class ${d.name}\n{\n${rows.join('\n\n')}\n}`;
	});
	if (m.root.t !== 'object') blocks.unshift(`// The root value is ${ref(m.root)}.`);
	const usings = ['System.Collections.Generic', ...(element ? ['System.Text.Json'] : []), 'System.Text.Json.Serialization'];
	return `${usings.map((u) => `using ${u};`).join('\n')}\n\n${blocks.join('\n\n')}\n`;
}

export const LANGUAGES = [
	{ id: 'typescript', label: 'TypeScript', ext: 'ts' },
	{ id: 'zod', label: 'Zod', ext: 'ts' },
	{ id: 'json-schema', label: 'JSON Schema', ext: 'schema.json' },
	{ id: 'go', label: 'Go', ext: 'go' },
	{ id: 'python', label: 'Python (Pydantic)', ext: 'py' },
	{ id: 'rust', label: 'Rust (serde)', ext: 'rs' },
	{ id: 'kotlin', label: 'Kotlin', ext: 'kt' },
	{ id: 'swift', label: 'Swift', ext: 'swift' },
	{ id: 'csharp', label: 'C#', ext: 'cs' }
] as const;

export type Language = (typeof LANGUAGES)[number]['id'];

export function printModel(m: Model, lang: Language, o: PrintOptions = {}): string {
	switch (lang) {
		case 'typescript':
			return ts(m, o);
		case 'zod':
			return zod(m);
		case 'json-schema':
			return jsonSchema(m);
		case 'go':
			return go(m);
		case 'python':
			return python(m);
		case 'rust':
			return rust(m);
		case 'kotlin':
			return kotlin(m);
		case 'swift':
			return swift(m);
		case 'csharp':
			return csharp(m);
	}
}

/** One-call helper: JSON text → source code. */
export function jsonToTypes(text: string, lang: Language, rootName = 'Root', o: PrintOptions = {}): string {
	return printModel(inferModel(text, rootName).model, lang, o);
}
