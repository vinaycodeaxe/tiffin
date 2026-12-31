<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import TaskList from './TaskList.svelte';
	import { calls, outcome, shareOf, stateOf, tasks } from './tasks.svelte.js';
	import { span } from './texts.js';

	/** In the header of every page while there are tasks that aren't on it: how they are, and the way to them. */
	let open = $state(false);
	let root: HTMLElement;
	let button: HTMLButtonElement;

	const busy = $derived(tasks.away.filter((task) => task.running));
	const ready = $derived(tasks.away.filter((task) => stateOf(task) === 'ready'));
	const share = $derived(busy.reduce((sum, task) => sum + shareOf(task), 0) / busy.length);
	/** The longest time left. Nobody knows it while one of them can't tell, or waits. */
	const minutes = $derived.by(() => {
		const all = busy.map((task) =>
			stateOf(task) === 'working' ? (task.run?.minutes ?? null) : null
		);
		return all.includes(null) ? null : Math.max(1, ...all.map(Number));
	});
	const words = $derived.by(() => {
		if (!busy.length && ready.length) return tr('{count} ready', { count: ready.length });
		const { length: count } = busy.length ? busy : tasks.away;
		return tr(count === 1 ? '{count} task' : '{count} tasks', { count });
	});
	const time = $derived(busy.length && minutes !== null ? tr(span(minutes)) : '');
	const calling = $derived(tasks.away.filter(calls));
	/** The dot stands for these words, which are for people who don't see it. */
	const news = $derived.by(() => {
		const { length: count } = calling.filter((task) => stateOf(task) === 'ready');
		const rest = calling.filter((task) => stateOf(task) !== 'ready');
		return [
			...(busy.length && count ? [tr('{count} ready', { count })] : []),
			...new Set(rest.map((task) => tr(outcome(task))))
		];
	});

	function close(refocus = false) {
		if (!open) return;
		open = false;
		if (refocus) button.focus();
	}
	function leave(event: Event) {
		const target = event.target as Node;
		// Pressing a button in Safari focuses not the button but the closest focusable element around it.
		if (root.contains(target) || (event.type === 'focusin' && target.contains(root))) return;
		close();
	}
	function escape(event: KeyboardEvent) {
		if (event.key === 'Escape') close(true);
	}
	afterNavigate(() => close());
</script>

<!-- A press or keyboard focus anywhere else closes it, and so does Escape. -->
<svelte:window onpointerdown={leave} onfocusin={leave} onkeydown={escape} />

<div class="tasks" bind:this={root}>
	<button
		type="button"
		aria-expanded={open}
		aria-controls="task-list"
		aria-label={[tr('Tasks'), [words, time].filter(Boolean).join(' · '), ...news].join('. ')}
		onclick={() => (open = !open)}
		bind:this={button}
	>
		<span class="sign">
			{#if busy.length}
				<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
					<circle cx="10" cy="10" r="8" />
					<circle cx="10" cy="10" r="8" pathLength="100" stroke-dasharray="{share * 100} 100" />
				</svg>
			{:else}
				<Icon name={ready.length ? 'check' : 'info'} size={20} stroke={2.25} />
			{/if}
			{#if calling.length}<span class="dot"></span>{/if}
		</span>
		<span class="words">
			<span>{words}</span>
			{#if time}<span>· {time}</span>{/if}
		</span>
	</button>
	{#if open}<TaskList />{/if}
</div>

<style>
	.tasks {
		flex: none;
	}
	@media (width >= 800px) {
		.tasks {
			position: relative;
		}
	}
	/* As with the meter beside it, the pill is lower than what fingers can press. */
	button {
		position: relative;
		isolation: isolate;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--s-2);
		block-size: 44px;
		min-inline-size: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	button::before {
		content: '';
		position: absolute;
		inset: 5px 4px;
		z-index: -1;
		border: 1px solid transparent;
		border-radius: 999px;
	}
	button:hover::before,
	button[aria-expanded='true']::before {
		background: var(--tile);
		border-color: var(--line-strong);
	}
	.sign {
		position: relative;
		display: grid;
		color: var(--accent);
	}
	:global([dir='rtl']) svg {
		scale: -1 1;
	}
	circle {
		fill: none;
		stroke: var(--line-strong);
		stroke-width: 3;
	}
	circle + circle {
		stroke: currentColor;
		transform: rotate(-90deg);
		transform-origin: center;
		transition: stroke-dasharray 400ms var(--ease);
	}
	.dot {
		position: absolute;
		inset: -3px -4px auto auto;
		inline-size: 10px;
		block-size: 10px;
		border: 2px solid var(--surface);
		border-radius: 50%;
		background: var(--warning);
	}
	.words {
		display: none;
	}
	@media (width >= 1100px) {
		button {
			padding-inline: 12px;
		}
		button::before {
			inset-inline: 0;
			border-color: var(--accent);
		}
		.words {
			display: flex;
			gap: 0.35em;
			font-variant-numeric: tabular-nums;
		}
	}
	:global([data-calm='true']) circle {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		circle + circle {
			transition: none;
		}
	}
</style>
