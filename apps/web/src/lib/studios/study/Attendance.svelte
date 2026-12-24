<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import {
		attendanceReport,
		MAX_COURSES,
		type ClassCount,
		type Standing
	} from '@tiffin/tools/lib/attendance';
	import { formatNumber } from '@tiffin/tools/lib/money';
	import Button from '#lib/ui/Button.svelte';
	import Desk from '../business/Desk.svelte';
	import Field from '../business/Field.svelte';
	import Rows from '../business/Rows.svelte';
	import { evaluate } from '../data/desk';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const blank = (): ClassCount => ({ name: '', attended: '', held: '', left: '' });
	let target = $state('75');
	let courses = $state([blank()]);
	const report = $derived(evaluate(() => attendanceReport(courses, target)));

	function reset() {
		target = '75';
		courses = [blank()];
	}

	function example() {
		target = '75';
		courses = [
			{ name: 'Physics', attended: '39', held: '48', left: '' },
			{ name: 'Mathematics', attended: '30', held: '45', left: '' },
			{ name: 'English', attended: '22', held: '30', left: '12' }
		];
	}

	const count = (n: number) => formatNumber(n, 'en-IN', 0);

	function percent({ percent, met }: Standing) {
		if (percent === null) return '—';
		const rounded = Math.round(percent * 100) / 100;
		// 74.996% must not read as a 75% that hasn't been met.
		const shown = !met && rounded >= Number(target) ? Math.floor(percent * 100) / 100 : rounded;
		return `${formatNumber(shown)}%`;
	}

	function advice({ outlook: o }: Standing) {
		const goal = `${formatNumber(Number(target))}%`;
		switch (o.kind) {
			case 'spare':
				if (!o.miss) return tr('Missing the next class would take you below {goal}.', { goal });
				return tr(
					o.miss === 1
						? 'You can miss the next class and stay at {goal} or above.'
						: 'You can miss the next {count} classes and stay at {goal} or above.',
					{ count: count(o.miss), goal }
				);
			case 'behind':
				return tr(
					o.attend === 1
						? 'Attend the next class to reach {goal}.'
						: 'Attend the next {count} classes without missing any to reach {goal}.',
					{ count: count(o.attend), goal }
				);
			case 'plan':
				if (!o.left) return tr('No classes are left, and you have reached {goal}.', { goal });
				if (!o.attend)
					return tr(
						o.left === 1
							? 'You stay at {goal} or above even if you miss the last class.'
							: 'You stay at {goal} or above even if you miss all {left} classes left.',
						{ goal, left: count(o.left) }
					);
				if (o.left === 1)
					return tr('Attend the last class to finish at {goal} or above.', { goal });
				return tr(
					'Attend at least {attend} of the {left} classes left to finish at {goal}. You can miss {miss}.',
					{ attend: count(o.attend), left: count(o.left), goal, miss: count(o.miss) }
				);
			case 'out':
				if (o.best === null) return tr('A target of 100% is out of reach once a class is missed.');
				if (!o.left) return tr('No classes are left, and you have not reached {goal}.', { goal });
				return tr('{goal} is out of reach. Attending every class left would give {best}%.', {
					goal,
					best: formatNumber(o.best)
				});
			default:
				return tr('No classes have been held yet.');
		}
	}
</script>

{#snippet meter(s: Standing)}
	<div class="meter" class:met={s.met} aria-hidden="true">
		<span style:width="{Math.min(100, s.percent ?? 0)}%"></span>
		<i style:inset-inline-start="{Number(target)}%"></i>
	</div>
{/snippet}

<Desk
	{takeFiles}
	heading={tr('Classes')}
	output={tr('Attendance')}
	error={report.error}
	onreset={reset}
>
	{#snippet fields()}
		<div class="actions">
			<Button icon="sparkles" size="sm" onclick={example}>{tr('Try a sample')}</Button>
		</div>
		<Field label={tr('Target attendance (%)')} bind:value={target} />
		<Rows
			bind:items={courses}
			title={(index: number) => tr('Subject {index}', { index })}
			addLabel={tr('Add subject')}
			removeLabel={(index: number) => tr('Remove subject {index}', { index })}
			max={MAX_COURSES}
			create={blank}
		>
			{#snippet children(course: ClassCount)}
				<Field
					label={tr('Subject name (optional)')}
					kind="text"
					limit={60}
					bind:value={course.name}
				/>
				<div class="fields">
					<Field label={tr('Classes attended')} kind="numeric" bind:value={course.attended} />
					<Field label={tr('Classes held')} kind="numeric" bind:value={course.held} />
				</div>
				<Field label={tr('Classes left (optional)')} kind="numeric" bind:value={course.left} />
			{/snippet}
		</Rows>
	{/snippet}
	{#if report.result}
		{@const { all, courses: standings } = report.result}
		<div role="status">
			<p class="answer">{percent(all)}</p>
			<p>
				{#if standings.filter(Boolean).length > 1}{tr('All subjects together.')}{/if}
				{advice(all)}
			</p>
		</div>
		{@render meter(all)}
		{#if standings.length > 1}
			<h3>{tr('Each subject')}</h3>
			<ul>
				{#each standings as standing, i (i)}
					<li>
						<div class="line">
							<strong>
								{courses[i]?.name.trim() || tr('Subject {index}', { index: i + 1 })}
							</strong>
							{#if standing}<strong>{percent(standing)}</strong>{/if}
						</div>
						{#if standing}
							{@render meter(standing)}
							<p>
								{tr('{attended} of {held} classes.', {
									attended: count(standing.attended),
									held: count(standing.held)
								})}
								{advice(standing)}
							</p>
						{:else}
							<p class="muted">
								{tr('Enter classes attended and held to include this subject.')}
							</p>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<p class="hint muted">
			{tr(
				'Attendance = classes attended ÷ classes held × 100. The line on each bar marks your target.'
			)}
		</p>
		<p class="hint muted">
			{tr(
				'Colleges can treat leave, late arrival and practicals differently. Check how yours counts them.'
			)}
		</p>
	{/if}
</Desk>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--s-4);
	}
	li {
		display: grid;
		gap: var(--s-2);
	}
	.line {
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
	}
	.line strong:last-child {
		font-variant-numeric: tabular-nums;
	}
	.meter {
		position: relative;
		height: 10px;
		border-radius: 5px;
		background: var(--tile);
		border: 1px solid var(--line-strong);
	}
	.meter span {
		display: block;
		height: 100%;
		border-radius: 4px;
		background: var(--danger);
	}
	.meter.met span {
		background: var(--success);
	}
	.meter i {
		position: absolute;
		top: -4px;
		bottom: -4px;
		width: 2px;
		margin-inline-start: -1px;
		background: var(--text);
	}
	@media print {
		.meter {
			print-color-adjust: exact;
		}
	}
</style>
