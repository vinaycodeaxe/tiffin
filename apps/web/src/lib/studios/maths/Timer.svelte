<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { clockText } from '@tiffin/tools/lib/duration';
	import { clockPlan, clockReading, type ClockMode } from '@tiffin/tools/lib/time-plans';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let mode = $state<ClockMode>('stopwatch');
	let countdown = $state('05:00');
	let focus = $state('25:00');
	let rest = $state('05:00');
	let rounds = $state('4');
	let elapsed = $state(0);
	let started = $state(false);
	let running = $state(false);
	let laps = $state<number[]>([]);
	let origin = 0;
	const plan = $derived(
		evaluate(() => clockPlan(mode, mode === 'countdown' ? countdown : focus, rest, rounds))
	);
	const reading = $derived(plan.result ? clockReading(plan.result, Math.floor(elapsed), tr) : null);
	const runState = $derived(
		!started ? uiLabel('Ready') : running ? uiLabel('Running') : uiLabel('Paused')
	);

	function update() {
		if (!running) return;
		elapsed = performance.now() - origin;
		if (reading?.done) running = false;
	}

	$effect(() => {
		if (!running) return;
		const timer = setInterval(update, 50);
		document.addEventListener('visibilitychange', update);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', update);
		};
	});

	function toggle() {
		if (running) {
			update();
			running = false;
		} else if (reading) {
			if (reading.done) elapsed = 0;
			// A callback is only a repaint. Resume from elapsed time without counting the pause.
			origin = performance.now() - elapsed;
			started = running = true;
		}
	}

	function lap() {
		update();
		laps.push(Math.floor(elapsed));
	}

	function reset() {
		started = running = false;
		origin = elapsed = 0;
		laps = [];
		countdown = rest = '05:00';
		focus = '25:00';
		rounds = '4';
	}
</script>

<Desk {takeFiles} title={tr('Clock')} output={tr('Time')} onreset={reset}>
	<fieldset disabled={started}>
		<legend class="visually-hidden">{tr('Clock settings')}</legend>
		<Segmented
			label={tr('Mode')}
			bind:value={mode}
			options={[
				{ value: 'stopwatch', label: 'Stopwatch' },
				{ value: 'countdown', label: 'Countdown' },
				{ value: 'rounds', label: 'Focus & rest' }
			]}
		/>
		{#if mode === 'countdown'}
			<Entry label={tr('Countdown duration')} bind:value={countdown} />
		{:else if mode === 'rounds'}
			<div class="fields">
				<Entry label={tr('Focus duration')} bind:value={focus} />
				<Entry label={tr('Rest duration')} bind:value={rest} />
				<Entry label={tr('Rounds (1–100)')} inputmode="numeric" bind:value={rounds} />
			</div>
			<p class="hint muted">
				{tr('Each round starts with focus. There is no rest after the last round.')}
			</p>
		{/if}
		{#if mode !== 'stopwatch'}
			<p class="hint muted">
				{tr('Use H:MM:SS, M:SS, 20min or 30s. Each duration can be up to 168 hours.')}
			</p>
		{/if}
	</fieldset>
	{#if plan.error}<p role="alert">{tr(plan.error)}</p>{/if}
	{#snippet actions()}
		<Button
			variant="primary"
			icon={running ? 'pause' : 'play'}
			disabled={!reading}
			onclick={toggle}
		>
			{running
				? tr('Pause')
				: reading?.done
					? tr('Start again')
					: started
						? tr('Resume')
						: tr('Start')}
		</Button>
		{#if mode === 'stopwatch'}
			<Button disabled={!running || laps.length >= 100} onclick={lap}>{tr('Lap')}</Button>
		{/if}
	{/snippet}
	{#snippet results()}
		{#if reading}
			<p role="status">
				{reading.done ? tr(reading.label) : `${tr(runState)} · ${tr(reading.label)}`}
			</p>
			<p class="answer mono" role="timer" aria-live="off" aria-label={tr(reading.label)}>
				{clockText(reading.ms)}
			</p>
		{/if}
		<p class="hint muted">
			{tr(
				"Silent, only in this tab. Closing the page clears the clock. Timing while the device sleeps or in the background isn't guaranteed."
			)}
		</p>
		{#if started}<p class="hint">{tr('Reset to change settings or start over.')}</p>{/if}
		{#if laps.length}
			<p role="status">
				{tr('Lap {count} of 100 · {value}', {
					count: laps.length,
					value: clockText(laps[laps.length - 1]!)
				})}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Lap details')} tabindex="0">
				<table aria-label={tr('Laps')}>
					<thead>
						<tr>
							<th scope="col">{tr('Lap')}</th>
							<th scope="col" class="num">{tr('Time')}</th>
							<th scope="col" class="num">{tr('Elapsed')}</th>
						</tr>
					</thead>
					<tbody>
						{#each laps as at, i (i)}
							<tr>
								<th scope="row">{i + 1}</th>
								<td class="num">{clockText(at - (laps[i - 1] ?? 0))}</td>
								<td class="num">{clockText(at)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/snippet}
</Desk>

<style>
	fieldset {
		display: grid;
		gap: var(--s-3);
		min-width: 0;
		padding: 0;
		margin: 0;
		border: 0;
	}
	[role='timer'] {
		font-size: clamp(1.25rem, 6vw, 3.25rem);
		font-variant-numeric: tabular-nums;
	}
</style>
