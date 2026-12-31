<script lang="ts">
	import { tick } from 'svelte';
	import { uiLabel, type TFile } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { download } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmButton from '#lib/ui/ConfirmButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import StopQuestion from './StopQuestion.svelte';
	import type { Task } from './task.svelte.js';
	import { nameOf, outcome, shareOf, stateOf, tasks } from './tasks.svelte.js';
	import { headline } from './texts.js';

	/** `ongone`: after something here has removed it. */
	let { task, ongone }: { task: Task; ongone: () => void } = $props();
	const id = $props.id();
	const at = $derived(stateOf(task));
	const name = $derived(nameOf(task));
	const says = $derived.by(() => {
		if (at === 'ready' || at === 'failed') return outcome(task);
		if (at === 'stopped') return uiLabel('Stopped');
		return task.run ? headline(task.run) : uiLabel('Working…');
	});
	/** The time left is that of a recipe's step, so it says which one. */
	const step = $derived.by(() => {
		const { at: steps = [], steps: all = [] } = task.run ?? {};
		return at === 'working' && all.length > 1 && steps.length === 1
			? tr('Step {step} of {count}', { step: steps[0]! + 1, count: all.length })
			: '';
	});
	/** What comes before the work, such as a download, has a colour of its own. */
	const first = $derived(task.run?.preparing ?? null);
	const result = $derived(
		at === 'ready' && task.run!.results.length === 1 ? task.run!.results[0] : undefined
	);

	let asking = $state(false);
	let row: HTMLElement;

	async function ask(on: boolean) {
		asking = on;
		await tick();
		// That's “Keep going” while asking, so holding Enter doesn't stop it by accident.
		row.querySelector<HTMLElement>(on ? '.ask button' : '.do button:last-of-type')?.focus();
	}
	function stop() {
		task.run?.cancel();
		if (task.run?.kept) return void ask(false);
		// Nothing is left of it.
		task.reset();
		ongone();
	}

	function save(file: TFile) {
		download(file);
		task.seen = task.saved = true;
	}
</script>

<li bind:this={row}>
	<span
		class="symbol"
		data-cat={at === 'failed' || at === 'ready' ? undefined : task.category}
		class:failed={at === 'failed'}
		class:ready={at === 'ready'}
	>
		<Icon
			name={at === 'ready' ? 'check' : at === 'failed' ? 'triangle-exclamation-point' : task.icon}
			size={18}
		/>
	</span>
	<div class="all">
		<div class="line">
			<p>
				<strong dir="auto" title={name} id="{id}-name">{name}</strong>
				<span>
					{task.title}&nbsp;·
					{#if step}<span>{step}&nbsp;·</span>{/if}
					<span>{tr(says)}</span>
				</span>
			</p>
			{#if !asking}
				<div class="do">
					<Button size="sm" aria-describedby="{id}-name" onclick={() => tasks.open(task)}>
						{tr('Open')}
					</Button>
					{#if task.running}
						<Button
							size="sm"
							aria-describedby="{id}-name"
							onclick={() => (task.run?.precious ? void ask(true) : stop())}
						>
							{tr('Stop')}
						</Button>
					{:else}
						{#if result}
							<Button
								size="sm"
								variant="primary"
								aria-describedby="{id}-name"
								onclick={() => save(result)}
							>
								{tr('Download')}
							</Button>
						{/if}
						<ConfirmButton
							size="sm"
							icon="x"
							aria-label={tr('Remove {name} from the list', { name })}
							ask={tasks.last(task)}
							question={tr('What’s done so far would be lost.')}
							confirm={tr('Remove')}
							onconfirm={() => {
								task.reset();
								ongone();
							}}
						/>
					{/if}
				</div>
			{/if}
		</div>
		{#if asking && task.run}
			<div class="ask"><StopQuestion run={task.run} onstay={() => ask(false)} onstop={stop} /></div>
		{/if}
		{#if task.running}
			<div class="bar" class:first={first !== null} aria-hidden="true">
				<span style:inline-size="{(first ?? shareOf(task)) * 100}%"></span>
			</div>
		{/if}
	</div>
</li>

<style>
	li {
		display: flex;
		gap: var(--s-3);
		padding-block: var(--s-3);
	}
	li + :global(li) {
		border-block-start: 1px solid var(--line);
	}
	.symbol {
		inline-size: 36px;
		block-size: 36px;
	}
	.failed {
		--cat: var(--danger);
	}
	.ready {
		--cat: var(--success);
	}
	.all {
		display: grid;
		flex: 1;
		gap: 10px;
		min-inline-size: 0;
	}
	/* Where a name would get too short beside the buttons, they take a line of their own. */
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2) var(--s-3);
	}
	p {
		display: grid;
		flex: 1 1 150px;
		min-inline-size: 0;
		font-size: var(--fs-14);
		line-height: var(--lines, 1.35);
	}
	/* On the side where lines start here, even if its letters run the other way. */
	strong {
		justify-self: start;
		max-inline-size: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	p span {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	/* The step and what it's at move to the next line in one piece each. */
	p span span {
		display: inline-block;
	}
	.do {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.ask {
		display: grid;
		gap: 10px;
	}
	.bar {
		block-size: 5px;
		border-radius: 999px;
		background: var(--tile);
		overflow: hidden;
	}
	.bar span {
		display: block;
		block-size: 100%;
		border-radius: inherit;
		background: var(--accent);
	}
	.bar.first span {
		background: var(--local);
	}
</style>
