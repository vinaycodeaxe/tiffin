<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError, uiLabel, type TFile } from '@tiffin/core';
	import { tick } from 'svelte';
	import {
		creditText,
		gradePercentage,
		gradeText,
		knownCgpa,
		MAX_GRADES,
		MAX_SEMESTERS,
		MAX_SUBJECTS,
		modelGrades,
		neededSgpa,
		OWN_POINTS,
		printedCgpa,
		transcript,
		type Semester,
		type Subject
	} from '@tiffin/tools/lib/grades';
	import { decimal } from '@tiffin/tools/lib/rational';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Desk from '../business/Desk.svelte';
	import Facts from '../business/Facts.svelte';
	import Field from '../business/Field.svelte';
	import { evaluate } from '../data/desk';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const subject = (credits = '', grade = '', name = ''): Subject => ({
		name,
		credits,
		grade,
		points: ''
	});
	const semester = (subjects = [subject(), subject(), subject(), subject()]): Semester => ({
		mode: 'subjects',
		subjects,
		sgpa: '',
		credits: ''
	});
	const RULES = [
		{ id: 'nine-five', label: 'CGPA × 9.5', multiply: '9.5', add: '0' },
		{ id: 'ten', label: 'CGPA × 10', multiply: '10', add: '0' },
		{ id: 'less', label: '(CGPA − 0.75) × 10', multiply: '10', add: '-7.5' }
	];
	let from = $state<'grades' | 'cgpa'>('grades');
	let known = $state('');
	let earlier = $state('');
	let best = $state('10');
	let scale = $state(modelGrades());
	let semesters = $state([semester()]);
	let multiply = $state(RULES[0]!.multiply);
	let add = $state(RULES[0]!.add);
	let target = $state('');
	let remaining = $state('');
	let editor = $state<HTMLDivElement>();
	let serial = 0;

	const record = $derived(
		evaluate(() => {
			if (from === 'cgpa') {
				if (!known.trim()) throw new ToolError('Enter your CGPA.');
				const t = knownCgpa(known, earlier, best);
				return { ...t, cgpa: t.cgpa! };
			}
			const t = transcript(scale, semesters);
			if (!t.cgpa)
				throw new ToolError('Enter the credits and grade of at least one subject with credits.');
			return { ...t, cgpa: printedCgpa(t.cgpa) };
		})
	);
	const rule = $derived(RULES.find((r) => r.multiply === multiply && r.add === add)?.id ?? 'own');
	const percent = $derived(
		record.result && evaluate(() => gradePercentage(record.result.cgpa, multiply, add))
	);
	const planning = $derived(
		target.trim() && remaining.trim() && (from === 'grades' || earlier.trim())
	);
	const plan = $derived(
		record.result && planning
			? evaluate(() => neededSgpa(record.result, target, remaining))
			: undefined
	);
	/** As worked out, or exactly as typed: three decimals would turn into another CGPA with two. */
	const cgpa = $derived(
		!record.result
			? ''
			: from === 'cgpa'
				? decimal(record.result.cgpa, 3)
				: gradeText(record.result.cgpa)
	);
	/** The rule with this CGPA in it, e.g. "8.34 × 9.5". */
	const sum = $derived.by(() => {
		if (!record.result) return '';
		const plus = add.trim().replace('-', '−');
		const start = `${cgpa} × ${multiply.trim()}`;
		if (!Number(add)) return start;
		return plus.startsWith('−') ? `${start} − ${plus.slice(1)}` : `${start} + ${plus}`;
	});

	function reset() {
		from = 'grades';
		known = earlier = '';
		best = '10';
		scale = modelGrades();
		semesters = [semester()];
		multiply = RULES[0]!.multiply;
		add = RULES[0]!.add;
		target = remaining = '';
	}

	function example() {
		if (from === 'cgpa') {
			known = '8.2';
			earlier = '60';
			target = '8.5';
			remaining = '60';
			return;
		}
		scale = modelGrades();
		semesters = [
			semester([
				subject('4', 'A+', 'Mathematics'),
				subject('4', 'B+', 'Physics'),
				subject('3', 'A', 'Programming'),
				subject('1.5', 'O', 'Workshop')
			]),
			{ ...semester(), mode: 'sgpa', sgpa: '8.4', credits: '20' }
		];
		target = '8.5';
		remaining = '22';
	}

	function restore() {
		scale = modelGrades();
		const kept = new Set([OWN_POINTS, ...scale.map((g) => g.id)]);
		for (const s of semesters)
			for (const row of s.subjects) if (!kept.has(row.grade)) row.grade = '';
	}

	async function focus(selector: string) {
		await tick();
		editor?.querySelector<HTMLElement>(selector)?.focus();
	}

	function addSubject(s: number) {
		semesters[s]!.subjects.push(subject());
		void focus(`[data-row="${s}-${semesters[s]!.subjects.length - 1}"] input`);
	}
	function removeSubject(s: number, i: number) {
		semesters[s]!.subjects.splice(i, 1);
		void focus(`[data-row="${s}-${Math.min(i, semesters[s]!.subjects.length - 1)}"] input`);
	}
	function addSemester() {
		semesters.push(semester());
		void focus(`[data-row="${semesters.length - 1}-0"] input`);
	}
	function removeSemester(s: number) {
		semesters.splice(s, 1);
		void focus(`[data-semester="${Math.min(s, semesters.length - 1)}"] summary`);
	}
	function addGrade() {
		scale.push({ id: `own-${++serial}`, name: '', points: '' });
		void focus(`[data-grade="${scale.length - 1}"] input`);
	}
	function removeGrade(i: number) {
		const { id } = scale[i]!;
		scale.splice(i, 1);
		for (const s of semesters) for (const row of s.subjects) if (row.grade === id) row.grade = '';
		void focus(`[data-grade="${Math.min(i, scale.length - 1)}"] input`);
	}
</script>

{#snippet grades()}
	<div class="editor" bind:this={editor}>
		<details>
			<summary>{tr('Grade scale')}</summary>
			<div class="body">
				<p class="hint muted">
					{tr(
						'Starts with the 10-point scale the UGC suggests. Change the letters and points to match your university.'
					)}
				</p>
				{#each scale as grade, i (grade.id)}
					<div
						class="grade"
						data-grade={i}
						role="group"
						aria-label={tr('Grade {index}', { index: i + 1 })}
					>
						<label>
							<span class:visually-hidden={i > 0}>{tr('Grade')}</span>
							<input
								class="input"
								dir="auto"
								maxlength="12"
								autocomplete="off"
								bind:value={grade.name}
							/>
						</label>
						<label>
							<span class:visually-hidden={i > 0}>{tr('Grade points')}</span>
							<input
								class="input mono"
								inputmode="decimal"
								maxlength="8"
								autocomplete="off"
								bind:value={grade.points}
							/>
						</label>
						<Button
							variant="ghost"
							icon="x"
							aria-label={tr('Remove grade {name}', { name: grade.name || String(i + 1) })}
							disabled={scale.length < 2}
							onclick={() => removeGrade(i)}
						/>
					</div>
				{/each}
				<div class="actions">
					<Button size="sm" icon="plus" disabled={scale.length >= MAX_GRADES} onclick={addGrade}>
						{tr('Add grade')}
					</Button>
					<Button size="sm" variant="ghost" onclick={restore}>
						{tr('Restore the UGC scale')}
					</Button>
				</div>
			</div>
		</details>

		{#each semesters as term, s (term)}
			{@const sgpa = record.result?.terms[s]?.sgpa}
			<details open data-semester={s}>
				<summary>
					{tr('Semester {index}', { index: s + 1 })}
					{#if sgpa}<span class="sgpa">SGPA {gradeText(sgpa)}</span>{/if}
				</summary>
				<div class="body" role="group" aria-label={tr('Semester {index}', { index: s + 1 })}>
					<div>
						<Segmented
							size="sm"
							label={tr('What to enter')}
							bind:value={term.mode}
							options={[
								{ value: 'subjects', label: 'Each subject' },
								{ value: 'sgpa', label: 'SGPA only' }
							]}
						/>
					</div>
					{#if term.mode === 'sgpa'}
						<div class="fields">
							<Field label="SGPA" bind:value={term.sgpa} />
							<Field label={tr('Credits in the semester')} bind:value={term.credits} />
						</div>
					{:else}
						{#each term.subjects as row, i (row)}
							<div
								class="subject"
								data-row="{s}-{i}"
								role="group"
								aria-label={tr('Subject {index}', { index: i + 1 })}
							>
								<label class="name">
									<span class:later={i > 0}>{tr('Subject (optional)')}</span>
									<input
										class="input"
										maxlength="60"
										autocomplete="off"
										placeholder={tr('Subject {index}', { index: i + 1 })}
										bind:value={row.name}
									/>
								</label>
								<label>
									<span class:later={i > 0}>{tr('Credits')}</span>
									<input
										class="input mono"
										inputmode="decimal"
										maxlength="6"
										autocomplete="off"
										bind:value={row.credits}
									/>
								</label>
								<label>
									<span class:later={i > 0}>{tr('Grade')}</span>
									<select class="input" bind:value={row.grade}>
										<option value="">{tr('Choose')}</option>
										{#each scale as grade (grade.id)}
											<option value={grade.id} dir="auto">{grade.name} ({grade.points})</option>
										{/each}
										<option value={OWN_POINTS}>{tr('Other points')}</option>
									</select>
								</label>
								<Button
									variant="ghost"
									icon="x"
									aria-label={tr('Remove subject {index}', { index: i + 1 })}
									disabled={term.subjects.length < 2}
									onclick={() => removeSubject(s, i)}
								/>
								{#if row.grade === OWN_POINTS}
									<label class="points">
										{tr('Grade points')}
										<input
											class="input mono"
											inputmode="decimal"
											maxlength="8"
											autocomplete="off"
											bind:value={row.points}
										/>
									</label>
								{/if}
							</div>
						{/each}
						<div class="actions">
							<Button
								size="sm"
								icon="plus"
								disabled={term.subjects.length >= MAX_SUBJECTS}
								onclick={() => addSubject(s)}
							>
								{tr('Add subject')}
							</Button>
						</div>
					{/if}
					{#if semesters.length > 1}
						<div class="actions">
							<Button size="sm" variant="ghost" icon="trash" onclick={() => removeSemester(s)}>
								{tr('Remove semester {index}', { index: s + 1 })}
							</Button>
						</div>
					{/if}
				</div>
			</details>
		{/each}
		<div class="actions">
			<Button icon="plus" disabled={semesters.length >= MAX_SEMESTERS} onclick={addSemester}>
				{tr('Add semester')}
			</Button>
		</div>
	</div>
{/snippet}

<Desk
	{takeFiles}
	heading={tr('Your grades')}
	output={tr('Grade averages')}
	error={record.error}
	onreset={reset}
>
	{#snippet fields()}
		<div>
			<Segmented
				label={tr('Start from')}
				bind:value={from}
				options={[
					{ value: 'grades', label: 'My grades' },
					{ value: 'cgpa', label: 'My CGPA' }
				]}
			/>
		</div>
		<div class="actions">
			<Button icon="play" size="sm" onclick={example}>{tr('Try a sample')}</Button>
		</div>
		{#if from === 'cgpa'}
			<Field label="CGPA" bind:value={known} />
		{:else}
			{@render grades()}
		{/if}
		<fieldset>
			<legend>{tr('Percentage rule')}</legend>
			<label>
				{tr('Rule')}
				<select
					class="input"
					value={rule}
					onchange={(e) => {
						const next = RULES.find((r) => r.id === e.currentTarget.value);
						if (next) ({ multiply, add } = next);
					}}
				>
					{#each RULES as { id, label } (id)}<option value={id}>{label}</option>{/each}
					<option value="own" disabled={rule !== 'own'}>{tr('Your own numbers')}</option>
				</select>
			</label>
			<div class="fields">
				<Field label={tr('Multiply CGPA by')} bind:value={multiply} />
				<Field label={tr('Then add')} kind="text" limit={12} bind:value={add} />
			</div>
			<p class="hint muted">
				{tr(
					'There’s no single rule for turning CGPA into a percentage. Use the one your university publishes.'
				)}
				{tr('To take a number away, put a minus sign before it.')}
			</p>
		</fieldset>
		<fieldset>
			<legend>{tr('Plan a target (optional)')}</legend>
			<div class="fields">
				<Field label={tr('Target CGPA')} bind:value={target} />
				<Field label={tr('Credits still to come')} bind:value={remaining} />
				{#if from === 'cgpa'}
					<Field label={tr('Credits so far')} bind:value={earlier} />
					<Field label={tr('Highest grade point')} bind:value={best} />
				{/if}
			</div>
		</fieldset>
	{/snippet}
	{#if record.result}
		{@const r = record.result}
		<div role="status">
			<p class="answer">
				{from === 'cgpa' && percent?.result ? `${gradeText(percent.result)}%` : `CGPA ${cgpa}`}
			</p>
			{#if percent?.result}
				<p>
					{tr('Percentage')}:
					<bdi dir="ltr">{sum} = <strong>{gradeText(percent.result)}%</strong></bdi>
				</p>
			{/if}
		</div>
		{#if percent?.error}<p role="alert">{tr(percent.error)}</p>{/if}
		{#if percent?.result && percent.result.n > 100n * percent.result.d}
			<p role="alert">{tr('This rule gives more than 100%. Check the numbers in it.')}</p>
		{/if}
		{#if r.unfinished}
			<p class="note">
				{tr(
					r.unfinished === 1
						? '1 row is not finished, so it is not counted.'
						: '{count} rows are not finished, so they are not counted.',
					{ count: r.unfinished }
				)}
			</p>
		{/if}
		{#if plan?.result}
			{@const need = plan.result}
			<div class="note" role="status">
				<strong>{tr('Target CGPA')}: {target.trim()}</strong>
				<p>
					{#if need.state === 'open'}
						{tr('You need an SGPA of {sgpa} or more across the next {credits} credits.', {
							sgpa: need.sgpa,
							credits: remaining
						})}
					{:else if need.state === 'met'}
						{tr('You will stay at or above it, whatever you score in the next {credits} credits.', {
							credits: remaining
						})}
					{:else}
						{tr(
							'Out of reach in {credits} credits. Top grades in all of them would bring your CGPA to {best}.',
							{ credits: remaining, best: need.best }
						)}
					{/if}
				</p>
			</div>
		{:else if plan?.error}
			<p role="alert">{tr(plan.error)}</p>
		{/if}
		{#if from === 'grades'}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Semester results')} tabindex="0">
				<table>
					<thead>
						<tr>
							<th scope="col">{tr('Semester')}</th>
							<th scope="col" class="num">{tr('Credits')}</th>
							<th scope="col" class="num">SGPA</th>
						</tr>
					</thead>
					<tbody>
						{#each r.terms as term, i (i)}
							<tr>
								<th scope="row">{i + 1}</th>
								<td class="num">{creditText(term.credits)}</td>
								<td class="num">{term.sgpa ? gradeText(term.sgpa) : '—'}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<Facts
				items={[
					[uiLabel('Total credits'), creditText(r.credits)],
					[uiLabel('Credits × grade points'), gradeText({ n: r.earned, d: 100_000n })]
				]}
			/>
			<p class="hint muted">
				{tr(
					'SGPA = credits × grade points, added up, ÷ total credits. CGPA does the same for every semester, before SGPAs are rounded, and the percentage uses the CGPA shown. A fail counts as 0 points here.'
				)}
			</p>
		{/if}
		<div class="actions no-print">
			<CopyButton
				size="md"
				text={percent?.result
					? `CGPA ${cgpa}\n${sum} = ${gradeText(percent.result)}%`
					: `CGPA ${cgpa}`}
				label={tr('Copy result')}
			/>
		</div>
	{/if}
</Desk>

<style>
	.editor,
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	details {
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		padding: 0 var(--s-3);
	}
	details[open] {
		padding-bottom: var(--s-3);
	}
	.sgpa {
		float: inline-end;
		color: var(--accent);
		font-variant-numeric: tabular-nums;
	}
	.grade,
	.subject {
		display: grid;
		gap: var(--s-2);
		align-items: end;
	}
	.grade {
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
	}
	.subject {
		/* “Credits” is one long word in some languages. */
		grid-template-columns: minmax(min-content, 1fr) minmax(0, 1.8fr) auto;
		overflow-wrap: break-word;
	}
	.name,
	.points {
		grid-column: 1 / -1;
	}
	.subject + .subject {
		border-top: 1px dashed var(--line);
		padding-top: var(--s-3);
	}
	@media (min-width: 560px) and (max-width: 899.98px), (min-width: 1080px) {
		.subject {
			grid-template-columns: minmax(0, 1.3fr) minmax(66px, 0.7fr) minmax(106px, 1fr) auto;
		}
		.name {
			grid-column: auto;
		}
		.subject + .subject {
			border-top: 0;
			padding-top: 0;
		}
		/* One row of headings is enough when the columns line up. */
		.later {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip: rect(0 0 0 0);
			white-space: nowrap;
		}
	}
	.note {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
</style>
