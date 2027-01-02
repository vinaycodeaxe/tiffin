<script lang="ts">
	import { tick } from 'svelte';
	import { uiLabel } from '@tiffin/core';
	import { RESUME_LIMITS, type ResumeEntry, type SectionKind } from '@tiffin/tools/lib/resume';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	/** One job, course, project or certificate. */
	interface Props {
		entry: ResumeEntry;
		kind: SectionKind;
		/** What it's called until it has a name of its own. */
		unnamed: string;
		/** The id of its first field. */
		first: string;
		up: boolean;
		down: boolean;
		onmove: (by: 1 | -1) => void;
		onremove: (name: string) => void;
	}
	let { entry = $bindable(), kind, unnamed, first, up, down, onmove, onremove }: Props = $props();
	const most = RESUME_LIMITS;

	type Key = 'title' | 'org' | 'place' | 'from' | 'to' | 'link';
	/** What each kind asks for, with how it calls it and an example. Pairs share a line. */
	const FIELDS: Partial<Record<SectionKind, [Key, string, string?][][]>> = {
		experience: [
			[['title', uiLabel('Job title')]],
			[
				['org', uiLabel('Company')],
				['place', uiLabel('Town or city')]
			],
			[
				['from', uiLabel('Start date'), 'Apr 2021'],
				['to', uiLabel('End date'), 'Present']
			]
		],
		education: [
			[['title', uiLabel('Course or degree')]],
			[
				['org', uiLabel('School or college')],
				['place', uiLabel('Town or city')]
			],
			[
				['from', uiLabel('Start date'), '2014'],
				['to', uiLabel('End date'), '2017']
			]
		],
		projects: [
			[['title', uiLabel('Project')]],
			[['link', uiLabel('Link')]],
			[
				['from', uiLabel('Start date')],
				['to', uiLabel('End date')]
			]
		],
		certificates: [
			[['title', uiLabel('Certificate')]],
			[
				['org', uiLabel('Issued by')],
				['from', uiLabel('Date')]
			],
			[['link', uiLabel('Link')]]
		],
		own: [
			[['title', uiLabel('Title')]],
			[
				['org', uiLabel('Organisation')],
				['place', uiLabel('Town or city')]
			],
			[
				['from', uiLabel('Start date')],
				['to', uiLabel('End date')]
			],
			[['link', uiLabel('Link')]]
		]
	};
	const rows = $derived(FIELDS[kind] ?? []);
	const name = $derived(entry.title.trim() || entry.org.trim() || unnamed);
	const limit = (key: Key) => (key === 'from' || key === 'to' ? most.date : most[key]);

	async function move(event: MouseEvent, by: 1 | -1) {
		const button = event.currentTarget as HTMLButtonElement;
		onmove(by);
		await tick();
		const other = by < 0 ? button.nextElementSibling : button.previousElementSibling;
		(button.disabled ? (other as HTMLElement | null) : button)?.focus();
	}
</script>

<div class="entry tile fields" id={entry.id} role="group" aria-label={name} tabindex="-1">
	{#each rows as row, r (r)}
		<div class="together" class:dates={row[0]?.[0] === 'from'}>
			{#each row as [key, label, example], c (key)}
				<label>
					{tr(label)}
					<input
						class="input"
						id={r || c ? undefined : first}
						dir={key === 'link' ? 'ltr' : 'auto'}
						inputmode={key === 'link' ? 'url' : undefined}
						autocapitalize={key === 'link' ? 'none' : undefined}
						autocomplete="off"
						maxlength={limit(key)}
						placeholder={example && tr('e.g. {example}', { example })}
						bind:value={entry[key]}
					/>
				</label>
			{/each}
		</div>
	{/each}
	{#if kind !== 'certificates'}
		<label>
			{tr('Description, one point on each line')}
			<textarea
				class="input"
				dir="auto"
				rows="3"
				maxlength={most.details}
				bind:value={entry.details}></textarea>
		</label>
	{/if}
	<div class="row">
		{#if up || down}
			<span class="order">
				<Button
					size="sm"
					variant="ghost"
					icon="arrow-up"
					aria-label={tr('Move {name} up', { name })}
					disabled={!up}
					onclick={(e: MouseEvent) => move(e, -1)}
				/>
				<Button
					size="sm"
					variant="ghost"
					icon="arrow-down"
					aria-label={tr('Move {name} down', { name })}
					disabled={!down}
					onclick={(e: MouseEvent) => move(e, 1)}
				/>
			</span>
		{/if}
		<Button
			size="sm"
			variant="ghost"
			icon="trash"
			aria-label={tr('Remove {name}', { name })}
			onclick={() => onremove(name)}
		>
			{tr('Remove')}
		</Button>
	</div>
</div>

<style>
	.together {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
		gap: var(--s-3);
	}
	.dates {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.entry {
		gap: var(--s-3);
	}
	.row {
		justify-content: flex-end;
	}
	.order {
		display: inline-flex;
	}
</style>
