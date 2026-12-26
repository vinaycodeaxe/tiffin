<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';
	import { today, toISODate } from '@tiffin/tools/lib/dates';
	import {
		gratuity,
		GRATUITY_CHECKED,
		GRATUITY_LIMIT,
		GRATUITY_SOURCES,
		roundingReason,
		type GratuityInput,
		type Service
	} from '@tiffin/tools/lib/gratuity';
	import { formatMoney } from '@tiffin/tools/lib/money';
	import Button from '#lib/ui/Button.svelte';
	import Desk from '../business/Desk.svelte';
	import Facts from '../business/Facts.svelte';
	import Field from '../business/Field.svelte';
	import { evaluate } from '../data/desk';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const blank = (): GratuityInput => ({
		basic: '',
		listed: '',
		fund: '',
		other: '',
		job: 'regular',
		died: false,
		start: '',
		end: toISODate(today()),
		limit: GRATUITY_LIMIT
	});
	let entry = $state(blank());
	const answer = $derived(evaluate(() => gratuity(entry)));

	const rupees = (paise: number) => formatMoney(paise / 100);
	// Persian would use a calendar of its own, unlike the date fields and the law.
	const long = (iso: string) =>
		new Intl.DateTimeFormat(language.current === 'en' ? 'en-IN' : language.current, {
			dateStyle: 'long',
			timeZone: 'UTC',
			calendar: 'gregory',
			numberingSystem: 'latn'
		}).format(new Date(iso));
	const span = (time: Partial<Service>) =>
		new Intl.ListFormat(language.current, { type: 'unit' }).format(
			(['year', 'month', 'day'] as const).flatMap((unit) => {
				const n = time[`${unit}s`];
				return n
					? new Intl.NumberFormat(language.current, {
							style: 'unit',
							unit,
							unitDisplay: 'long',
							numberingSystem: 'latn'
						}).format(n)
					: [];
			})
		);
</script>

<Desk
	{takeFiles}
	heading={tr('Pay and job')}
	output={tr('Gratuity')}
	error={answer.error}
	onreset={() => (entry = blank())}
>
	{#snippet fields()}
		<div class="actions">
			<Button
				icon="play"
				size="sm"
				onclick={() =>
					(entry = {
						...blank(),
						basic: '25000',
						listed: '12500',
						fund: '3000',
						other: '19500',
						start: '2018-04-16'
					})}
			>
				{tr('Try a sample')}
			</Button>
		</div>
		<fieldset>
			<legend>{tr('Pay for the last month (₹)')}</legend>
			<Field label={tr('Basic pay and dearness allowance')} bind:value={entry.basic} />
			<div>
				<Field
					label={tr('House rent and travel allowances')}
					placeholder="0"
					bind:value={entry.listed}
				/>
				<p class="hint muted">
					{tr('Add overtime, commission and any bonus the law requires.')}
				</p>
			</div>
			<Field
				label={tr('Employer’s PF and pension share')}
				placeholder="0"
				bind:value={entry.fund}
			/>
			<div>
				<Field label={tr('Other allowances')} placeholder="0" bind:value={entry.other} />
				<p class="hint muted">
					{tr('Such as a special or medical allowance. Leave out incentives and reimbursements.')}
				</p>
			</div>
		</fieldset>
		<label>
			{tr('Kind of job')}
			<select class="input" bind:value={entry.job}>
				<option value="regular">{tr('Regular job')}</option>
				<option value="fixed">{tr('Fixed-term contract')}</option>
				<option value="journalist">{tr('Working journalist')}</option>
			</select>
		</label>
		<div class="fields">
			<Field label={tr('Start date')} kind="date" bind:value={entry.start} />
			<Field label={tr('End date')} kind="date" bind:value={entry.end} />
		</div>
		<label class="check">
			<input type="checkbox" bind:checked={entry.died} />
			{tr('It ended by death or disablement')}
		</label>
		<div>
			<Field label={tr('Limit on gratuity (₹)')} bind:value={entry.limit} />
			<p class="hint muted">{tr('Set by the government. A contract can give more.')}</p>
		</div>
	{/snippet}
	{#if answer.result}
		{@const r = answer.result}
		<div role="status">
			<p class="answer">{r.from ? tr('Not enough service yet') : rupees(r.amount)}</p>
			{#if r.from}
				<p>
					{tr('It takes {time} of service, reached on {date}.', {
						time: span({ years: r.needed }),
						date: long(r.from)
					})}
				</p>
			{/if}
		</div>
		<Facts
			items={[
				[uiLabel('Wages that count, per month'), rupees(r.wages)],
				[uiLabel('Length of service'), span(r.service)],
				...(r.from
					? []
					: ([
							[uiLabel('Years paid for'), String(r.years)],
							...(r.full > r.amount ? [[uiLabel('Before the limit'), rupees(r.full)]] : []),
							...(r.taxed ? [[uiLabel('Taxable part'), rupees(r.taxed)]] : []),
							[uiLabel('To be paid by'), long(r.due)]
						] as [string, string][]))
			]}
		/>
		<div class="tile">
			<h3>{tr('How this is worked out')}</h3>
			{#if !r.from}
				<p class="formula" dir="ltr">
					{rupees(r.wages)} ÷ 26 × 15 × {r.years} = {rupees(r.full)}
				</p>
			{/if}
			<p>{tr('Each year gives 15 days’ wages. A day is a month’s wages divided by 26.')}</p>
			{#if r.pay > r.wages}
				<p>
					{r.half
						? tr(
								'Basic pay and dearness allowance are less than half of all pay, so half of all pay counts.'
							)
						: tr(
								'Only basic pay and dearness allowance count, because the rest is at most half of all pay.'
							)}
				</p>
			{/if}
			{#if !r.from && r.part !== 'none'}
				<p>{tr(roundingReason(r.part, span({ ...r.service, years: 0 })))}</p>
			{/if}
			{#if !r.from}
				<p>
					{tr(
						'Up to ₹20 lakh is free of income tax. It can be less if you had tax-free gratuity before. Gratuity under the government’s own service rules is free in full.'
					)}
				</p>
			{/if}
		</div>
		{#if [r.named, r.deemed, r.prorata, r.other].some((n) => n !== null)}
			<div class="tile">
				<h3>{tr('Where the rules aren’t clear')}</h3>
				<ul>
					{#if r.named !== null}
						<li>
							{tr(
								'The Code on Social Security counts all pay except what it lists, and other allowances aren’t listed. The labour ministry’s answers leave them out. If they count in full, this is {amount}.',
								{ amount: rupees(r.named) }
							)}
						</li>
					{/if}
					{#if r.deemed !== null}
						<li>
							{tr(
								'High Courts have counted a last year with at least 240 days of work as a whole one. Then this is {amount}.',
								{ amount: rupees(r.deemed) }
							)}
						</li>
					{/if}
					{#if r.prorata !== null}
						<li>
							{tr(
								'For a fixed term and after a death, the Code says “pro rata” without explaining it. By the exact time worked, this is {amount}.',
								{ amount: rupees(r.prorata) }
							)}
						</li>
					{/if}
					{#if r.other !== null}
						<li>
							{tr(
								'The Income-tax Act still names the gratuity Act of 1972. That normally means the Code that replaced it. If not, only {amount} is free of tax: half a month’s basic pay and dearness allowance for each completed year.',
								{ amount: rupees(r.other) }
							)}
						</li>
					{/if}
				</ul>
			</div>
		{/if}
		<details>
			<summary>{tr('Official sources')}</summary>
			<ul>
				{#each GRATUITY_SOURCES as { name, url } (url)}
					<li><a href={url} target="_blank" rel="noopener noreferrer" lang="en">{name}</a></li>
				{/each}
			</ul>
		</details>
		<p class="hint muted">
			{tr('An estimate, not legal advice. Rules checked on {date}.', {
				date: long(GRATUITY_CHECKED)
			})}
		</p>
	{/if}
</Desk>

<style>
	.tile {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.formula {
		font-size: var(--fs-16);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.2em;
	}
	details ul {
		font-size: var(--fs-14);
	}
	.hint {
		margin-block-start: var(--s-1);
	}
</style>
