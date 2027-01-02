/** Reports for other programs and people. Secrets are always masked in them: reports get sent around. */
import { renderMessage, type UiMessage } from '@tiffin/core';
import { toCsv } from '../../lib/pdf-tables';
import { safeCell } from '../../lib/formula-guard';
import { masked, type Secret } from './collect';

export type ReportKind = 'csv' | 'json' | 'sarif';
type Say = (message: UiMessage) => string;

const LEVELS = { 3: 'high', 2: 'medium', 1: 'low' } as const;
const LEVEL = { 3: 'error', 2: 'warning', 1: 'note' } as const;
const rows = (secrets: Secret[], say: Say) =>
	secrets.flatMap((s) =>
		s.places.map((p) => ({
			weight: s.weight, severity: LEVELS[s.weight], what: say(s.title), rule: s.rule, name: p.name ?? '', file: p.path, line: p.line,
			commit: p.commit?.id ?? '', date: p.commit ? new Date(p.commit.time * 1000).toISOString().slice(0, 10) : '', onlyInHistory: !!p.old, value: masked(s.value, '***')
		}))
	);

export function writeReport(secrets: Secret[], kind: ReportKind, say: Say = renderMessage): string {
	const list = rows(secrets, say);
	if (kind === 'sarif') return JSON.stringify(sarif(secrets, list), null, 2) + '\n';
	const plain = list.map(({ weight: _, ...row }) => row);
	if (kind === 'json') return JSON.stringify(plain, null, 2) + '\n';
	return toCsv([['severity', 'what', 'rule', 'name', 'file', 'line', 'commit', 'date', 'only in history', 'value'], ...plain.map((r) => Object.values(r).map((v) => safeCell(String(v))))]);
}

/** SARIF 2.1.0, which GitHub, Azure DevOps and editors can show beside the code. */
function sarif(secrets: Secret[], list: ReturnType<typeof rows>) {
	const rules = [...new Map(secrets.map((s) => [s.rule, s])).values()];
	const place = new Map(rules.map((r, i) => [r.rule, i]));
	const seen = new Map<string, number>();
	return {
		$schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
		version: '2.1.0',
		runs: [
			{
				tool: {
					driver: {
						name: 'Tiffin Secret scanner', informationUri: 'https://tiffin.tools/tools/secret-scanner',
						rules: rules.map((r) => ({ id: r.rule, shortDescription: { text: renderMessage(r.title) }, defaultConfiguration: { level: LEVEL[r.weight] } }))
					}
				},
				results: list.map((r) => {
					// Two in one line need numbers of their own, which stay the same from one report to the next.
					const key = `${r.rule}:${r.file}:${r.commit}:${r.name}:${r.value}`;
					const turn = (seen.get(key) ?? 0) + 1;
					seen.set(key, turn);
					return {
						ruleId: r.rule, ruleIndex: place.get(r.rule)!, level: LEVEL[r.weight],
						message: { text: [r.what, r.name, r.value, r.onlyInHistory ? `only in old versions since commit ${r.commit}` : ''].filter(Boolean).join(' · ') },
						locations: [{ physicalLocation: { artifactLocation: { uri: r.file.split('/').map(encodeURIComponent).join('/') }, region: { startLine: r.line } } }],
						partialFingerprints: { 'secret/v1': `${key}:${turn}` }
					};
				})
			}
		]
	};
}
