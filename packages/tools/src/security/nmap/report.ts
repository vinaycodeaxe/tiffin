/** A scan as a table, a workbook, Markdown or a page to print. Nothing in a scan can become markup or a formula. */
import { rowWriter } from '../../lib/row-export';
import type { Change } from './compare';
import { CHANGES, type Scans } from './open';
import { isOpen, serviceName, software, titleOf, type Host, type Port } from './scan';
import { isoTime } from '../when';

const iso = (ms: number) => (ms ? isoTime(ms).slice(0, 19).replace('T', ' ') : '');
const PORT_HEAD = ['Address', 'Names', 'MAC', 'Vendor', 'System', 'Port', 'Protocol', 'State', 'Service', 'Product', 'Version', 'Details', 'CPE', 'Scripts'];
const portCells = (host: Host, port: Port) => [host.address, host.names.join(' '), host.mac, host.vendor, host.os[0]?.name ?? '', port.number, port.protocol, port.state, serviceName(port), port.product, port.version, port.extra, port.cpe.join(' '), port.scripts.map(({ id, output }) => `${id}: ${output}`).join('\n')];
const CELL = 32_000;
const cut = (text: string) => (text.length > CELL ? `${text.slice(0, CELL)}…` : text);

export function portTable(scans: Scans, safe: boolean): Blob {
	const writer = rowWriter('csv', { safe });
	writer.head(PORT_HEAD);
	for (const host of scans.scan.hosts) for (const port of host.ports) writer.row(portCells(host, port));
	return writer.end();
}

export async function workbook(scans: Scans): Promise<Blob> {
	const { writeWorkbook } = await import('../../lib/sheets');
	const cells = (row: (string | number)[]) => row.map((cell) => (typeof cell === 'number' ? { v: cell, t: String(cell) } : cut(cell)));
	const { hosts } = scans.scan;
	const sheets = [
		{ name: 'Hosts', rows: [['Address', 'Names', 'MAC', 'Vendor', 'State', 'System', 'Open ports'], ...hosts.map((host) => cells([host.address, host.names.join(' '), host.mac, host.vendor, host.state, host.os[0]?.name ?? '', host.ports.filter(isOpen).length]))] },
		{ name: 'Ports', rows: [PORT_HEAD, ...hosts.flatMap((host) => host.ports.map((port) => cells(portCells(host, port))))] }
	];
	if (scans.other) sheets.push({ name: 'Changes', rows: [['Change', 'Address', 'Name', 'Port', 'Before', 'After'], ...scans.changes.map((one) => [CHANGES[one.kind], one.host, one.name, one.port, one.before, one.after])] });
	return writeWorkbook(sheets);
}

/** What the report says around the scan, in the language of the page. */
export interface ReportWords {
	lang: string;
	rtl: boolean;
	title: string;
	/** Name and value of what's known about the whole scan. */
	facts: [name: string, value: string][];
	findings: { title: string; hint: string; evidence: string[] }[];
	worthALook: string;
	hosts: string;
	address: string;
	name: string;
	system: string;
	port: string;
	state: string;
	service: string;
	version: string;
	changes: string;
	change: string;
	before: string;
	after: string;
	openPorts: string;
	kinds: Record<Change['kind'], string>;
	/** "No open ports were found." */
	nothing: string;
	note: string;
}

const listedHosts = (scans: Scans) => scans.scan.hosts.filter(({ state }) => state !== 'down');
const shownPorts = (host: Host) => host.ports.filter((port) => isOpen(port) || port.scripts.length);
const aside = (host: Host) => [host.names.join(', '), [host.mac, host.vendor].filter(Boolean).join(' '), host.os[0] && `${host.os[0].name}${host.os[0].accuracy < 100 ? ` (${host.os[0].accuracy} %)` : ''}`].filter(Boolean).join(' · ');

// ── Markdown ──────────────────────────────────────────────────────

/** Text that stays text: no links, tables or headings come out of it. */
const md = (text: string) => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|#~]/g, '\\$&').replace(/^(\s*)([-+]|\d+[.)])(?=\s)/, '$1\\$2').replace(/\b(?:https?|ftp):(?=\/\/)|\bwww(?=\.)/gi, '$&\\');
const code = (text: string) => {
	const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)));
	return `${fence}\n${text}\n${fence}`;
};
const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
const table = (head: string[], rows: string[][]) => [row(head.map(md)), row(head.map(() => '---')), ...rows.map((cells) => row(cells.map(md)))];

export function markdown(scans: Scans, words: ReportWords, scripts: boolean): Blob {
	const out: string[] = [`# ${md(words.title)}`, '', ...words.facts.map(([name, value]) => `- **${md(name)}:** ${md(value)}`), ''];
	if (words.findings.length) {
		out.push(`## ${md(words.worthALook)}`, '');
		for (const { title, hint, evidence } of words.findings) out.push(`### ${md(title)}`, '', md(hint), '', ...evidence.map((line) => `- ${md(line)}`), '');
	}
	if (scans.other) out.push(`## ${md(words.changes)}`, '', ...table([words.change, words.address, words.port, words.before, words.after], scans.changes.map((one) => [words.kinds[one.kind], [one.host, one.name && `(${one.name})`].filter(Boolean).join(' '), one.port, one.before, one.after])), '');
	out.push(`## ${md(words.hosts)}`, '');
	for (const host of listedHosts(scans)) {
		const ports = shownPorts(host);
		out.push(`### ${md(host.address || titleOf(host))}`, '');
		if (aside(host)) out.push(md(aside(host)), '');
		if (!ports.length) out.push(md(words.nothing), '');
		else out.push(...table([words.port, words.state, words.service, words.version], ports.map((port) => [`${port.number}/${port.protocol}`, port.state, serviceName(port), software(port)])), '');
		if (scripts) for (const [where, list] of [...ports.map((port) => [`${port.number}/${port.protocol} · `, port.scripts] as const), ['', host.scripts] as const]) for (const { id, output } of list) if (output) out.push(`**${where}${md(id)}**`, '', code(output), '');
	}
	out.push(md(words.note), '');
	return new Blob([out.join('\n')], { type: 'text/markdown' });
}

// ── A page to print ───────────────────────────────────────────────

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const html = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c]!).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd');
const STYLE = `:root{color-scheme:light}body{max-width:60rem;margin:2rem auto;padding:0 1rem;font:15px/1.5 system-ui,sans-serif;color:#16181d;background:#fff}h1{font-size:1.7rem;margin:0 0 1rem}h2{margin:2rem 0 .5rem;font-size:1.25rem;border-bottom:1px solid #ccd;padding-bottom:.25rem}h3{margin:1.25rem 0 .25rem;font-size:1rem}p{margin:.25rem 0}.aside,dt{color:#555b66}dl{display:grid;grid-template-columns:max-content 1fr;gap:.15rem 1rem;margin:0}dd{margin:0;overflow-wrap:anywhere}table{width:100%;margin:.5rem 0;border-collapse:collapse;font-size:.9rem}th,td{padding:.3rem .5rem;border:1px solid #ccd;text-align:start;vertical-align:top;overflow-wrap:break-word}th{background:#f2f4f7}tr{break-inside:avoid}h3{break-after:avoid}pre{margin:.25rem 0 .75rem;padding:.5rem;background:#f5f6f8;font-size:.8rem;white-space:pre-wrap;overflow-wrap:anywhere}ul{margin:.25rem 0;padding-inline-start:1.25rem}li{overflow-wrap:anywhere}footer{margin-top:2rem;color:#555b66;font-size:.85rem}@media print{body{margin:0;max-width:none;font-size:11px}}`;

export function page(scans: Scans, words: ReportWords, scripts: boolean): Blob {
	const ltr = (text: string) => `<bdi dir="ltr">${html(text)}</bdi>`;
	const grid = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((cell) => `<th>${html(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
	const parts: string[] = [
		`<!doctype html><html lang="${html(words.lang)}" dir="${words.rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="robots" content="noindex"><title>${html(words.title)}</title><style>${STYLE}</style></head><body><h1>${html(words.title)}</h1><dl>${words.facts.map(([name, value]) => `<dt>${html(name)}</dt><dd><bdi>${html(value)}</bdi></dd>`).join('')}</dl>`
	];
	if (words.findings.length) parts.push(`<h2>${html(words.worthALook)}</h2>`, ...words.findings.map(({ title, hint, evidence }) => `<h3>${html(title)}</h3><p>${html(hint)}</p><ul>${evidence.map((line) => `<li>${ltr(line)}</li>`).join('')}</ul>`));
	if (scans.other) parts.push(`<h2>${html(words.changes)}</h2>`, scans.changes.length ? grid([words.change, words.address, words.port, words.before, words.after], scans.changes.map((one) => [html(words.kinds[one.kind]), ltr([one.host, one.name && `(${one.name})`].filter(Boolean).join(' ')), ltr(one.port), ltr(one.before), ltr(one.after)])) : '<p>–</p>');
	parts.push(`<h2>${html(words.hosts)}</h2>`);
	for (const host of listedHosts(scans)) {
		const ports = shownPorts(host);
		parts.push(`<h3>${ltr(host.address || titleOf(host))}</h3>${aside(host) ? `<p class="aside">${ltr(aside(host))}</p>` : ''}`);
		parts.push(ports.length ? grid([words.port, words.state, words.service, words.version], ports.map((port) => [`${port.number}/${port.protocol}`, port.state, serviceName(port), software(port)].map(ltr))) : `<p>${html(words.nothing)}</p>`);
		if (scripts) for (const [where, list] of [...ports.map((port) => [`${port.number}/${port.protocol} · `, port.scripts] as const), ['', host.scripts] as const]) for (const { id, output } of list) if (output) parts.push(`<p><strong>${ltr(where + id)}</strong></p><pre dir="ltr">${html(output)}</pre>`);
	}
	parts.push(`<footer>${html(words.note)}</footer></body></html>`);
	return new Blob(parts, { type: 'text/html' });
}
export { iso };
