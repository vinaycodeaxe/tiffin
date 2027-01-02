<script lang="ts">
	import { uiLabel, messageDetail, type UiMessage } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import {
		CronError,
		describeCron,
		nextRuns,
		parseCron,
		PRESETS,
		type Cron
	} from '@tiffin/tools/lib/cron';
	import { isValidZone, localZone, timeZones, toHuman, toIso } from '@tiffin/tools/lib/datetime';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let expr = $state('30 9 * * 1-5');
	let zone = $state(localZone());
	let count = $state(10);
	const zones = timeZones();
	const zoneOk = $derived(isValidZone(zone));

	const result = $derived.by(
		(): { ok: true; cron: Cron } | { ok: false; error: UiMessage; field?: string } => {
			try {
				return { ok: true, cron: parseCron(expr) };
			} catch (e) {
				return {
					ok: false,
					error: messageDetail(e),
					field: e instanceof CronError ? e.field : undefined
				};
			}
		}
	);
	const text = $derived(
		result.ok ? describeCron(result.cron, language.current === 'en' ? undefined : tr) : ''
	);
	const runs = $derived(
		result.ok ? nextRuns(result.cron, new Date(), count, zoneOk ? zone : 'UTC') : []
	);

	const fields = $derived.by(() => {
		const parts = expr.trim().split(/\s+/);
		if (result.ok && result.cron.macro)
			return [{ name: 'shortcut', label: 'Shortcut', text: result.cron.macro }];
		const names =
			parts.length >= 6
				? ['second', 'minute', 'hour', 'day-of-month', 'month', 'day-of-week', 'year']
				: ['minute', 'hour', 'day-of-month', 'month', 'day-of-week'];
		const labels: Record<string, string> = {
			second: 'Second',
			minute: 'Minute',
			hour: 'Hour',
			'day-of-month': uiLabel('Day of month'),
			month: 'Month',
			'day-of-week': uiLabel('Day of week'),
			year: 'Year'
		};
		return names
			.slice(0, Math.max(parts.length, 5))
			.map((n, i) => ({ name: n, label: labels[n]!, text: parts[i] ?? '' }));
	});
</script>

<datalist id="cron-tz">
	{#each zones as z (z)}<option value={z}></option>{/each}
</datalist>

<div class="studio">
	<section class="card pane" aria-label={tr('Cron expression')}>
		<label class="field">
			<span class="label">{tr('Cron expression')}</span>
			<span class="exprrow">
				<input
					dir="ltr"
					id="cron-input"
					class="input mono expr"
					bind:value={expr}
					spellcheck="false"
					autocomplete="off"
					aria-invalid={!result.ok}
					aria-describedby="cron-meaning"
				/>
				<CopyButton text={expr} />
			</span>
		</label>
		<div class="fields" role="list" aria-label={tr('Fields')}>
			{#each fields as f (f.name)}
				<div class="f" role="listitem" class:bad={!result.ok && result.field === f.name}>
					<code>{f.text || '·'}</code>
					<span>{tr(f.label)}</span>
				</div>
			{/each}
		</div>
		<div id="cron-meaning" class="meaning" aria-live="polite">
			{#if result.ok}
				<p class="say">“{text}”</p>
				{#if !result.cron.dom.any && !result.cron.dow.any}
					<p class="muted small">
						<Icon name="info" size={14} />
						{tr('Both day fields are set, so it runs when')} <em>{tr('either')}</em>
						{tr('matches (standard cron behaviour).')}
					</p>
				{/if}
			{:else}
				<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(result.error)}
				</p>
			{/if}
		</div>
		<div class="presets" aria-label={tr('Presets')} role="group">
			{#each PRESETS as p (p.expr)}
				<button type="button" class:on={p.expr === expr.trim()} onclick={() => (expr = p.expr)}>
					{tr(p.label)}
				</button>
			{/each}
		</div>
	</section>

	<section class="card pane" aria-labelledby="runs-h">
		<div class="runs-head">
			<h2 id="runs-h" class="h">{tr('Next runs')}</h2>
			<label class="field tz">
				<span class="label">{tr('Time zone')}</span>
				<input
					dir="ltr"
					class="input mono"
					list="cron-tz"
					bind:value={zone}
					aria-invalid={!zoneOk}
					spellcheck="false"
				/>
			</label>
			<label class="field">
				<span class="label">{tr('How many')}</span>
				<select class="input" bind:value={count}>
					<option value={5}>5</option>
					<option value={10}>10</option>
					<option value={25}>25</option>
				</select>
			</label>
		</div>
		{#if !zoneOk}<p class="err">{tr('Unknown time zone — showing UTC.')}</p>{/if}
		{#if result.ok && result.cron.reboot}
			<p class="muted">
				{tr('@reboot runs once when the machine (or cron daemon) starts — it has no schedule.')}
			</p>
		{:else if result.ok && !runs.length}
			<p class="err">
				{tr('This schedule never runs in the next 10 years (for example 30 February).')}
			</p>
		{:else if result.ok}
			<ol class="runs">
				{#each runs as r, i (r.getTime())}
					<li>
						<span class="n mono">{i + 1}</span>
						<span>{toHuman(r.getTime(), zoneOk ? zone : 'UTC', language.intl)}</span>
						<code class="muted">
							{toIso(BigInt(r.getTime()) * 1_000_000n, zoneOk ? zone : 'UTC')}
						</code>
					</li>
				{/each}
			</ol>
		{/if}
	</section>

	<details class="card pane help">
		<summary>{tr('Syntax cheat sheet')}</summary>
		<table>
			<caption class="visually-hidden">{tr('Cron syntax')}</caption>
			<tbody>
				<tr><th scope="row"><code>*</code></th><td>{tr('every value')}</td></tr>
				<tr><th scope="row"><code>5,10</code></th><td>{tr('a list')}</td></tr>
				<tr><th scope="row"><code>1-5</code></th><td>{tr('a range (MON-FRI works too)')}</td></tr>
				<tr><th scope="row"><code>*/15</code></th><td>{tr('every 15th value')}</td></tr>
				<tr>
					<th scope="row"><code>L</code></th><td>
						{tr('last day of the month (day field) ·')} <code>5L</code>
						{tr('last Friday')}
					</td>
				</tr>
				<tr><th scope="row"><code>15W</code></th><td>{tr('weekday nearest the 15th')}</td></tr>
				<tr><th scope="row"><code>1#2</code></th><td>{tr('second Monday of the month')}</td></tr>
				<tr>
					<th scope="row"><code>@daily</code></th><td>
						{tr('also @hourly, @weekly, @monthly, @yearly, @reboot')}
					</td>
				</tr>
			</tbody>
		</table>
		<p class="muted small">
			{tr(
				'5 fields: minute hour day month weekday. 6 fields add seconds first (Quartz, Spring, node-cron); a 7th is the year.'
			)}
		</p>
	</details>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.field {
		display: grid;
		gap: 6px;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.exprrow {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.expr {
		font-size: var(--fs-20);
		min-height: 52px;
	}
	.fields {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.f {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: 6px 10px;
		border-radius: 10px;
		background: var(--tile);
		border: 1px solid var(--line);
		min-width: 84px;
	}
	.f code {
		font-size: var(--fs-16);
		font-weight: 600;
	}
	.f span {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.f.bad {
		border-color: var(--danger);
		background: var(--danger-soft);
	}
	.meaning {
		min-height: 32px;
	}
	.say {
		font-size: var(--fs-20);
		font-weight: 600;
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		display: flex;
		gap: 6px;
		align-items: center;
		color: var(--danger);
	}
	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.presets button {
		min-height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-12);
		cursor: pointer;
	}
	.presets button.on,
	.presets button:hover {
		border-color: var(--accent);
	}
	.runs-head {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-3);
	}
	.runs-head .h {
		flex: 1 1 auto;
		font-size: var(--fs-16);
		align-self: center;
	}
	.tz {
		min-width: min(100%, 260px);
	}
	.runs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.runs li {
		display: grid;
		grid-template-columns: 2.5rem minmax(0, 1fr) auto;
		gap: 8px;
		align-items: center;
		padding: 6px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.runs .n {
		color: var(--muted);
	}
	.runs code {
		font-size: var(--fs-12);
	}
	@media (max-width: 640px) {
		.runs li {
			grid-template-columns: 2rem minmax(0, 1fr);
		}
		.runs code {
			grid-column: 2;
		}
	}
	.help summary {
		cursor: pointer;
		font-weight: 600;
	}
	table {
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	th,
	td {
		text-align: start;
		padding: 4px 10px 4px 0;
		border-top: 1px solid var(--line);
	}
	@media (pointer: coarse) {
		.presets button {
			min-height: 44px;
		}
	}
	@media (pointer: coarse) {
		.help summary {
			min-height: 44px;
			padding-block: 10px;
		}
	}
</style>
