<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { TFile } from '@tiffin/core';
	import {
		checklist,
		decodeChecklist,
		presets,
		roleNames,
		roles,
		sources,
		type Checklist,
		type Preset,
		type Role,
		type Rule
	} from '@tiffin/tools/lib/application';
	import { savedCodes } from '#lib/stores/checklists.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import BlankChecklist from './applicants/BlankChecklist.svelte';
	import ChecklistActions from './applicants/ChecklistActions.svelte';
	import FileSlot from './applicants/FileSlot.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let pending = $state.raw<TFile[]>([]);
	let sheet = $state.raw(checklist('custom'));
	let occupied = $state<Partial<Record<Role, boolean>>>({});
	let generation = $state(0);
	let sample = $state(false);
	let incoming = $state.raw<Checklist | null>();
	let linkError = $state('');
	const defaults = checklist('custom').rules;
	const enabled = $derived(roles.filter((role) => sheet.rules[role]));
	const hasFiles = $derived(pending.length || roles.some((role) => occupied[role]));
	const hiddenFiles = $derived(
		roles.some(
			(role) => occupied[role] && (!sheet.rules[role] || sheet.rules[role]?.format === 'live')
		)
	);

	function start(next: Checklist, example = false) {
		generation++;
		sheet = next;
		pending = [];
		sample = example;
	}
	function change(role: Role, rule?: Rule) {
		sheet = { preset: 'custom', rules: { ...sheet.rules, [role]: rule } };
	}

	function accept(next?: Checklist) {
		if (next) start(next);
		incoming = undefined;
		void goto(location.pathname, { shallow: true, replace: true, reset: false }).catch(() => {
			linkError = 'Could not clear the link. Reloading will reopen it.';
		});
	}

	function readLink() {
		const hash = location.hash;
		if (!hash) {
			incoming = undefined;
			return;
		}
		const saved = hash.startsWith('#saved=');
		if (!saved && !hash.startsWith('#check=')) return;
		linkError = '';
		incoming = decodeChecklist(hash.slice(7));
		if (saved && incoming) {
			try {
				if (!savedCodes().includes(hash.slice(7))) incoming = null;
				else if (!hasFiles) accept(incoming);
			} catch {
				incoming = null;
			}
		}
	}
	onMount(() => {
		pending = takeFiles();
		readLink();
		window.addEventListener('hashchange', readLink);
		return () => window.removeEventListener('hashchange', readLink);
	});
</script>

{#if incoming !== undefined}
	<section class="card setup review" aria-label={tr('Checklist review')}>
		{#if incoming}
			<h2>{tr('Review shared requirements')}</h2>
			<BlankChecklist sheet={incoming} />
			<p>
				{tr(
					'Compare these limits with the current notice before using them. Applying starts with empty file slots.'
				)}
			</p>
			<Button variant="primary" onclick={() => incoming && accept(incoming)}>
				{tr('Apply requirements')}
			</Button>
		{:else}
			<p role="alert">
				{tr(
					'This checklist link is invalid, outdated or no longer saved. No requirements have been applied.'
				)}
			</p>
		{/if}
		<Button onclick={() => accept(checklist('custom'))}>{tr('Start blank')}</Button>
		{#if hasFiles}
			<Button variant="ghost" onclick={() => accept()}>{tr('Keep current checklist')}</Button>
		{/if}
	</section>
{/if}
{#if linkError}<p role="alert">{tr(linkError)}</p>{/if}
<div class="workspace" hidden={incoming !== undefined}>
	<aside class="card setup" aria-label={tr('Checklist settings')}>
		<h2>{tr('Choose requirements')}</h2>
		<label class="source">
			{tr('Form or example')}
			<select
				class="input"
				value={sheet.preset}
				onchange={(e) => (sheet = checklist(e.currentTarget.value as Preset))}
			>
				{#each Object.entries(presets) as [id, name] (id)}
					<option value={id}>{tr(name)}</option>
				{/each}
			</select>
		</label>
		{#if sheet.preset === 'custom'}
			<p>
				{tr(
					'Use the latest notice. Edit the limits for each file you need, or just inspect its format and size.'
				)}
			</p>
		{:else}
			<div class="reference">
				<p>{tr('Cycle example only · Reviewed 16 December 2026')}</p>
				{#if sheet.preset === 'gate-2027'}
					<a href={sources.gate} target="_blank" rel="noopener noreferrer">
						{tr('GATE photograph and signature specifications')}
					</a>
					<a href={sources.documents} target="_blank" rel="noopener noreferrer">
						{tr('Supporting PDFs · guideline 6')}
					</a>
				{:else}
					<a href={sources.ssc} target="_blank" rel="noopener noreferrer">
						{tr('SSC CHSL notice · section 9.6, pages 11–12 and 53 (PDF)')}
					</a>
				{/if}
				<p>{tr('Review manually against the current notice. This is not a registration link.')}</p>
			</div>
		{/if}
		<fieldset>
			<legend>{tr('Include in this checklist')}</legend>
			{#each roles as role (role)}
				<label>
					<input
						type="checkbox"
						checked={!!sheet.rules[role]}
						disabled={sheet.preset === 'ssc-chsl-2026' && role === 'photo'}
						onchange={(e) => change(role, e.currentTarget.checked ? defaults[role] : undefined)}
					/>
					{tr(roleNames[role])}{sheet.rules[role]?.format === 'live' ? ' ' + tr('· live') : ''}
				</label>
			{/each}
		</fieldset>
		<p class="muted">
			{tr('Partial sets are fine. Switching requirements changes the checks, not your files.')}
		</p>
		{#if !hasFiles}
			<Button icon="play" onclick={() => start(checklist('gate-2027'), true)}>
				{tr('Try example mismatch')}
			</Button>
		{/if}
		<Button variant="ghost" icon="refresh-cw" onclick={() => start(checklist('custom'))}>
			{tr('Reset checklist')}
		</Button>
	</aside>
	<div class="slots">
		<div>
			<h2>{tr('Check your files')}</h2>
			<p class="muted">
				{tr(
					'Choose a role for each file. Only the listed limits are checked, not identity, visual quality or acceptance.'
				)}
			</p>
		</div>
		{#if pending.length}
			<p class="notice" role="status">
				{tr('Assign your selected files below. Files already on the shelf stay there separately.')}
			</p>
		{/if}
		{#if !enabled.length}
			<p class="notice" role="status">{tr('Include a photo, signature or PDF to start.')}</p>
		{/if}
		{#if hiddenFiles}
			<p class="notice" role="status">
				{tr(
					'Files for hidden roles are still in memory. Switch back to see them or reset the checklist to clear all files.'
				)}
			</p>
		{/if}
		{#key generation}
			{#each roles as role (role)}
				{@const rule = sheet.rules[role]}
				{#if rule?.format === 'live'}
					<section class="card live" aria-label={tr('Live photo')}>
						<h3>
							<Icon name="camera" size={20} />
							{tr('Photo · Complete on the official portal')}
						</h3>
						<p>
							{tr(
								'Take a live photo inside the official form. Do not upload a prepared photo for this step.'
							)}
						</p>
					</section>
				{/if}
				<FileSlot
					{role}
					rule={rule ?? defaults[role]!}
					active={!!rule && rule.format !== 'live'}
					preset={sheet.preset}
					change={(r: Rule) => change(role, r)}
					sample={sample && role === 'signature'}
					choices={pending.filter((f) => (f.type === 'application/pdf') === (role === 'pdf'))}
					take={(file: TFile) => (pending = pending.filter((f) => f !== file))}
					occupied={(value: boolean) => {
						occupied[role] = value;
						if (value && role === 'signature') sample = false;
					}}
				/>
			{/each}
		{/key}
		<p class="muted">
			{tr(
				'Files chosen here stay in memory, off the shelf. Download what you need before resetting or leaving.'
			)}
		</p>
	</div>
	<section class="card setup" aria-label={tr('Save or share requirements')}>
		{#key sheet}
			<ChecklistActions {sheet} />
		{/key}
	</section>
</div>

<style>
	.workspace,
	.slots,
	.setup,
	.reference,
	.source {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
		align-items: start;
	}
	.setup {
		padding: var(--s-4);
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	.workspace[hidden] {
		display: none;
	}
	.review {
		max-width: 640px;
		margin-inline: auto;
	}
	h2 {
		font-size: var(--fs-20);
	}
	.source,
	legend {
		font-weight: 600;
	}
	.source {
		gap: 6px;
	}
	p,
	.reference,
	fieldset,
	.source {
		font-size: var(--fs-14);
	}
	.reference {
		gap: var(--s-2);
	}
	.reference a {
		min-height: 24px;
		text-decoration: underline;
	}
	.input {
		font-size: var(--fs-16);
	}
	fieldset {
		border: 0;
		border-top: 1px solid var(--line);
		margin: 0;
		padding: 8px 0 0;
	}
	legend {
		padding: 0 var(--s-2) 0 0;
	}
	fieldset label {
		display: flex;
		gap: var(--s-2);
		align-items: center;
		min-height: 38px;
		cursor: pointer;
	}
	input {
		width: 19px;
		height: 19px;
		accent-color: var(--accent);
	}
	.live,
	.notice {
		padding: var(--s-4);
		background: var(--local-soft);
		border-radius: var(--r-tile);
	}
	h3 {
		color: var(--local);
		font-size: var(--fs-16);
		margin: 0 0 6px;
	}
	h3 :global(svg) {
		display: inline-block;
		vertical-align: middle;
	}
	@media (min-width: 880px) {
		.workspace {
			grid-template-columns: 304px minmax(0, 1fr);
			grid-template-rows: auto 1fr;
			gap: var(--s-5);
		}
		.slots {
			grid-column: 2;
			grid-row: 1 / span 2;
		}
	}
	@media (max-width: 879px) {
		fieldset {
			display: flex;
			flex-wrap: wrap;
			gap: 0 var(--s-3);
		}
	}
	@media (pointer: coarse) {
		fieldset label {
			min-height: 44px;
		}
	}
</style>
