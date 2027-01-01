<script lang="ts">
	import { tick } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import TaskRow from './TaskRow.svelte';
	import { tasks } from './tasks.svelte.js';

	/** The tasks that aren't on this page. */
	let list = $state<HTMLElement>();

	/** The button in use goes with its row, so the keyboard moves to the next one. */
	async function gone(at: number) {
		await tick();
		const rows = list?.querySelectorAll('li');
		const next = rows?.[Math.min(at, rows.length - 1)]?.querySelector('button');
		if (next) next.focus();
		else document.getElementById('main')?.focus();
	}
</script>

<section id="task-list" aria-labelledby="task-list-h">
	<h2 id="task-list-h">{tr('Tasks')}</h2>
	<ul bind:this={list}>
		{#each tasks.away as task, i (task.id)}
			<TaskRow {task} ongone={() => gone(i)} />
		{/each}
	</ul>
	<p>
		<span class="with-mouse">
			{tasks.away.every((task) => task.safe)
				? tr('Tasks go on while you use Tiffin, even after a refresh. Keep this tab open.')
				: tr('Tasks go on while you use Tiffin. Keep this tab open.')}
		</span>
		<span class="with-touch">
			{tr('This runs on your device, so keep Tiffin open and the screen on.')}
		</span>
	</p>
</section>

<style>
	/* Under its button. Phones give it all their width, down to the tab bar. */
	section {
		position: fixed;
		inset: calc(var(--header-h) + 6px) 8px auto;
		display: flex;
		flex-direction: column;
		max-block-size: calc(100dvh - var(--header-h) - 57px - env(safe-area-inset-bottom) - 14px);
		border: 1px solid var(--line-strong);
		border-radius: 16px;
		background: var(--surface);
		box-shadow: var(--shadow-2);
	}
	@media (width >= 800px) {
		section {
			position: absolute;
			inset: calc(100% + 8px) 0 auto auto;
			inline-size: 480px;
			max-block-size: min(560px, 100dvh - var(--header-h) - 24px);
		}
		:global([dir='rtl']) section {
			inset-inline: auto 0;
		}
	}
	h2 {
		padding: 14px var(--s-4) 4px;
		font-size: var(--fs-16);
	}
	ul {
		flex: 1;
		min-block-size: 0;
		margin: 0;
		padding: 0 var(--s-4);
		overflow-y: auto;
		overscroll-behavior: contain;
		list-style: none;
	}
	p {
		padding: 10px var(--s-4) 12px;
		border-block-start: 1px solid var(--line);
		color: var(--muted);
		font-size: var(--fs-12);
		line-height: var(--lines, 1.4);
	}
</style>
