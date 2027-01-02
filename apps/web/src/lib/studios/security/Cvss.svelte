<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { messageDetail, uiLabel, type UiMessage } from '@tiffin/core';
	import {
		METRICS,
		readVector,
		scoresOf,
		startOf,
		vectorOf,
		type Group,
		type Metric,
		type Values,
		type Version
	} from '@tiffin/tools/security/cvss';
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { cancelQueryWrite, readQuery, writeQuery } from '#lib/url-state.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CalcActions from '../CalcActions.svelte';

	/** Heartbleed (CVE-2014-0160), as FIRST scores it in its examples. */
	const SAMPLES: Record<Version, string> = {
		'4.0': 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N/E:A',
		'3.1': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N'
	};
	const SITE = 'first.org/cvss';
	const TITLES: [Group, title: UiMessage][] = [
		['attack', uiLabel('How it’s attacked')],
		['harm', uiLabel('Harm to the weak system')],
		['others', uiLabel('Harm to other systems')],
		['today', uiLabel('What’s known today')],
		['needs', uiLabel('In your own systems')],
		['changed', uiLabel('What’s different there')]
	];
	/** Version 3.1 doesn't keep the weak system and others apart: what suffers most counts. */
	const titleOf = (group: Group) =>
		group === 'harm' && version === '3.1'
			? uiLabel('Harm where it’s greatest')
			: TITLES.find(([one]) => one === group)![1];

	let version = $state<Version>('4.0');
	let values = $state<Record<Version, Values>>({ '4.0': startOf('4.0'), '3.1': startOf('3.1') });
	/** What's in the vector's field while it isn't one. */
	let typed = $state<string>();
	let error = $state<UiMessage>('');
	let note = $state<'sample' | 'old'>();

	const metrics = $derived(METRICS[version]);
	const own = $derived(values[version]);
	const vector = $derived(vectorOf(version, own));
	const result = $derived(scoresOf(version, own));
	const inGroup = (group: Group) => metrics.filter((metric) => metric.group === group);
	const isSet = (...groups: Group[]) =>
		metrics.some(({ id, group }) => groups.includes(group) && own[id] !== 'X');
	/** They stay as somebody leaves them, but show what a vector brings along. */
	let isOpen = $state({ today: false, needs: false });
	function openWhatIsSet() {
		if (isSet('today')) isOpen.today = true;
		if (isSet('needs', 'changed')) isOpen.needs = true;
	}
	const more = $derived(inGroup('more').filter(({ id }) => own[id] !== 'X'));
	const chosen = ({ id, options }: Metric) => options.find(({ code }) => code === own[id])!;

	function choose(id: string, code: string) {
		own[id] = code;
		typed = note = undefined;
		error = '';
	}
	function take(text: string) {
		note = undefined;
		try {
			const read = readVector(text);
			version = read.version;
			values[read.version] = read.values;
			typed = undefined;
			error = '';
			if (read.isOld) note = 'old';
			openWhatIsSet();
		} catch (e) {
			typed = text;
			error = text.trim() ? messageDetail(e) : '';
		}
	}
	function reset() {
		values[version] = startOf(version);
		typed = note = undefined;
		error = '';
	}

	const summary = $derived(
		`CVSS ${version}: ${result.score.toFixed(1)} (${result.severity})\n${vector}`
	);
	const report = $derived(
		[
			summary,
			...TITLES.flatMap(([group]) => {
				const none = group === 'harm' || group === 'others' ? 'N' : group === 'attack' ? '' : 'X';
				const lines = inGroup(group)
					.filter(({ id }) => own[id] !== none)
					// For the weak system and for others, these questions are the same.
					.map((metric) => {
						const id = group === 'changed' ? ` (${metric.id})` : '';
						return `- ${tr(metric.question)}${id} ${tr(chosen(metric).text)}`;
					});
				return lines.length ? ['', tr(titleOf(group)), ...lines] : [];
			})
		].join('\n')
	);

	onMount(() => {
		const given = readQuery().get('vector');
		if (given) take(given.slice(0, 400));
	});
	onDestroy(cancelQueryWrite);
	let untouched = true;
	$effect(() => {
		const link = { vector: vector === vectorOf(version, startOf(version)) ? '' : vector };
		if (untouched) untouched = false;
		else writeQuery(link);
	});
</script>

{#snippet choice(metric: Metric)}
	<fieldset>
		<legend>
			{tr(metric.question)}
			<small lang="en" translate="no">{metric.name} ({metric.id})</small>
		</legend>
		{#each metric.options as option (option.code)}
			<label class:on={own[metric.id] === option.code}>
				<input
					type="radio"
					name={`${version}-${metric.id}`}
					checked={own[metric.id] === option.code}
					onchange={() => choose(metric.id, option.code)}
				/>
				<span>
					<strong lang="en" translate="no">{option.name}</strong>
					{tr(option.text)}
					{#if option.example}<span class="example">{tr(option.example)}</span>{/if}
				</span>
			</label>
		{/each}
	</fieldset>
{/snippet}

<div class="studio">
	<Segmented
		label={tr('Version')}
		bind:value={
			() => version,
			(next) => {
				version = next;
				typed = note = undefined;
				error = '';
				openWhatIsSet();
			}
		}
		options={[
			{ value: '4.0', label: 'CVSS 4.0' },
			{ value: '3.1', label: 'CVSS 3.1' }
		]}
	/>
	<p class="card score" role="status" translate="no">
		<strong class="number">{result.score.toFixed(1)}</strong>
		<span>
			<strong class="severity" lang="en">{result.severity}</strong>
			<small lang="en">
				{(result.parts.length > 1
					? result.parts.map(([name, score]) => `${name} ${score.toFixed(1)}`)
					: [result.name]
				).join(' · ')}
			</small>
		</span>
		<span class="scale" aria-hidden="true">
			<span style:inline-size="{result.score * 10}%"></span>
		</span>
	</p>
	<section class="card pane" aria-label={tr('Vector')}>
		<label class="field">
			{tr('Vector')}
			<input
				class="input mono"
				dir="ltr"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				translate="no"
				aria-invalid={!!error}
				aria-describedby="cvss-vector"
				value={typed ?? vector}
				oninput={(e) => take(e.currentTarget.value)}
			/>
		</label>
		<p class="hint" id="cvss-vector">
			{tr('It changes with every choice. You can also paste one.')}
		</p>
		{#if error}<p class="problem" role="alert">{tr(error)}</p>{/if}
		{#if note === 'sample'}
			<p>{tr('This is {name}, as FIRST scores it.', { name: 'Heartbleed (CVE-2014-0160)' })}</p>
		{:else if note === 'old'}
			<p>
				{tr('The vector is version 3.0. Its score here is that of 3.1, which can differ by 0.1.')}
			</p>
		{/if}
		<div class="row">
			<CopyButton text={summary} label={tr('Copy score and vector')} variant="primary" size="md" />
			<Button
				icon="play"
				onclick={() => {
					take(SAMPLES[version]);
					note = 'sample';
				}}
			>
				{tr('Try a sample')}
			</Button>
		</div>
	</section>

	{#each ['attack', 'harm', 'others'] as const as group (group)}
		{@const own = inGroup(group)}
		{#if own.length}
			<section class="card pane" aria-labelledby={`cvss-${group}`}>
				<h2 id={`cvss-${group}`}>{tr(titleOf(group))}</h2>
				<div class="metrics">
					{#each own as metric (version + metric.id)}{@render choice(metric)}{/each}
				</div>
			</section>
		{/if}
	{/each}

	<details class="card pane" bind:open={isOpen.today}>
		<summary>
			<h2>{tr(titleOf('today'))}</h2>
			<span class="hint">{tr('Optional. It can only lower the score.')}</span>
		</summary>
		<div class="metrics">
			{#each inGroup('today') as metric (version + metric.id)}{@render choice(metric)}{/each}
		</div>
	</details>
	<details class="card pane" bind:open={isOpen.needs}>
		<summary>
			<h2>{tr(titleOf('needs'))}</h2>
			<span class="hint">{tr('Optional. It makes the score fit your organisation.')}</span>
		</summary>
		<div class="metrics">
			{#each inGroup('needs') as metric (version + metric.id)}{@render choice(metric)}{/each}
		</div>
		<h3>{tr(titleOf('changed'))}</h3>
		<div class="changed">
			{#each inGroup('changed') as metric (version + metric.id)}
				<label class="field">
					<span lang="en" translate="no">{metric.name} ({metric.id})</span>
					<select
						class="input"
						value={own[metric.id]}
						onchange={(e) => choose(metric.id, e.currentTarget.value)}
					>
						{#each metric.options as { code, name, text } (code)}
							<option value={code}>{code === 'X' ? tr(text) : name}</option>
						{/each}
					</select>
				</label>
			{/each}
		</div>
	</details>
	{#if more.length}
		<p>
			{tr('Also in the vector, without changing the score: {parts}', {
				parts: more.map((metric) => `${metric.name}: ${chosen(metric).name}`).join(', ')
			})}
		</p>
	{/if}

	<section class="card pane" aria-labelledby="cvss-report">
		<h2 id="cvss-report">{tr('For a report')}</h2>
		<pre>{report}</pre>
		<div class="row"><CopyButton text={plain(report)} label={tr('Copy text')} size="md" /></div>
		<p class="hint">
			{tr('CVSS belongs to FIRST.Org. Whoever publishes a score should name its vector, too.')}
			<a href={`https://www.${SITE}/`} target="_blank" rel="noopener noreferrer">{SITE}</a>
		</p>
	</section>
	<CalcActions onreset={reset} />
</div>

<style>
	.studio,
	.pane,
	.field {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	.studio {
		gap: var(--s-4);
	}
	.pane {
		gap: var(--s-3);
		padding: clamp(12px, 3vw, 24px);
	}
	/* In sight while somebody goes through the questions. */
	.score {
		position: sticky;
		inset-block-start: calc(var(--header-h) + 8px);
		z-index: 5;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 0 var(--s-4);
		padding: var(--s-2) var(--s-4) var(--s-3);
		box-shadow: var(--shadow-2);
	}
	.number {
		font-size: var(--fs-40);
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}
	.severity {
		display: block;
		font-size: var(--fs-20);
	}
	.example {
		color: var(--muted);
	}
	small,
	.hint {
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.scale {
		grid-column: 1 / -1;
		block-size: 6px;
		border-radius: 3px;
		overflow: hidden;
		background: var(--tile);
		outline: 1px solid var(--line);
	}
	.scale span {
		display: block;
		block-size: 100%;
		background: var(--accent);
	}
	.field {
		gap: 6px;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.field .input {
		font-weight: 400;
	}
	.problem {
		color: var(--danger);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	h2 {
		font-size: var(--fs-20);
	}
	h3 {
		font-size: var(--fs-16);
	}
	.metrics {
		display: grid;
		gap: var(--s-5);
	}
	.changed {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
		gap: var(--s-3);
	}
	@media (width >= 900px) {
		.metrics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	fieldset {
		display: grid;
		align-content: start;
		gap: 6px;
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-block-end: 6px;
		padding: 0;
		font-weight: 600;
	}
	legend small {
		display: block;
	}
	fieldset label {
		display: flex;
		gap: var(--s-3);
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		cursor: pointer;
	}
	fieldset label.on {
		border-color: var(--accent);
		background: var(--primary-soft);
	}
	fieldset input {
		flex: none;
		inline-size: 24px;
		block-size: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	fieldset label strong {
		margin-inline-end: 4px;
	}
	summary {
		cursor: pointer;
		min-block-size: 24px;
	}
	summary h2 {
		display: inline;
	}
	summary .hint {
		display: block;
	}
	details {
		gap: 0;
	}
	details[open] {
		gap: var(--s-4);
	}
	pre {
		margin: 0;
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
