<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { taskPath } from '#lib/i18n/tool-pages.js';
	import type { TFile } from '@tiffin/core';
	import {
		checklist,
		decodeChecklist,
		presets,
		formats,
		roleNames,
		roles,
		sources,
		type Checklist,
		type Preset,
		type Role,
		type Rule,
		type Rules
	} from '@tiffin/tools/lib/application';
	import { savedCodes } from '#lib/stores/checklists.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import BlankChecklist from './applicants/BlankChecklist.svelte';
	import type { SlotStatus } from './applicants/check';
	import ChecklistActions from './applicants/ChecklistActions.svelte';
	import FileSlot from './applicants/FileSlot.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let pending = $state.raw<TFile[]>([]);
	let sheet = $state.raw(checklist('custom'));
	type Slot = { hasInput(): boolean; status(): SlotStatus };
	let slots = $state<Partial<Record<Role, Slot>>>({});
	let generation = $state(0);
	let sample = $state<'signature' | 'pdf'>();
	let incoming = $state.raw<Checklist | null>();
	let linkError = $state('');
	let omitted: Rules = {};
	let upload: Rule | undefined;
	const defaults = checklist('custom').rules;
	const enabled = $derived(roles.filter((role) => sheet.rules[role]));
	const hasFiles = $derived(pending.length || roles.some((role) => slots[role]?.hasInput()));
	const hiddenFiles = $derived(
		roles.some(
			(role) =>
				slots[role]?.hasInput() && (!sheet.rules[role] || sheet.rules[role]?.format === 'live')
		)
	);
	const path = $derived(taskPath('application-file-checker', page.params.lang));

	function setRules(next: Checklist) {
		omitted = {};
		upload = undefined;
		sheet = next;
	}

	function jump(id: string) {
		const heading = document.getElementById(id);
		heading?.focus({ preventScroll: true });
		heading?.scrollIntoView({ block: 'start', behavior: 'instant' });
	}

	function start(example?: 'signature' | 'pdf') {
		if (example && hasFiles) return;
		generation++;
		pending = [];
		sample = example;
		setRules(
			example === 'pdf'
				? { preset: 'custom', rules: { pdf: { format: 'pdf', maxKB: 200, maxPages: 1 } } }
				: checklist(example ? 'gate-2027' : 'custom')
		);
		if (example) void tick().then(() => jump(`slot-${example}`));
	}
	function change(role: Role, rule?: Rule) {
		sheet = { preset: 'custom', rules: { ...sheet.rules, [role]: rule } };
	}

	function include(role: Role, enabled: boolean) {
		if (!enabled) omitted[role] = sheet.rules[role];
		change(role, enabled ? (omitted[role] ?? defaults[role]) : undefined);
	}

	function livePhoto(live: boolean) {
		if (live) upload = sheet.rules.photo;
		change('photo', live ? { format: 'live' } : (upload ?? defaults.photo));
	}

	function accept(next?: Checklist) {
		if (next) setRules(next);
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
				{hasFiles
					? tr(
							'Compare these limits with the current notice. Applying them keeps your files in place.'
						)
					: tr(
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
		{#if hasFiles}
			<Button variant="ghost" onclick={() => accept()}>{tr('Keep current checklist')}</Button>
		{:else}
			<Button onclick={() => accept(checklist('custom'))}>{tr('Start blank')}</Button>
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
				onchange={(e) => setRules(checklist(e.currentTarget.value as Preset))}
			>
				{#each Object.entries(presets) as [id, name] (id)}
					<option value={id}>{tr(name)}</option>
				{/each}
			</select>
		</label>
		{#if !hasFiles}
			<div class="examples">
				<Button icon="file-text" onclick={() => start('pdf')}>
					{tr('Try a sample PDF · 1 page, 200 KB limit')}
				</Button>
				<Button icon="signature" onclick={() => start('signature')}>
					{tr('Try example mismatch')}
				</Button>
			</div>
		{/if}
		<section class="reuse" aria-label={tr('Save or share requirements')}>
			{#key [sheet, path]}
				<ChecklistActions {sheet} {path} />
			{/key}
		</section>
		{#if sheet.preset === 'custom'}
			<p>
				{tr(
					'Use the latest notice. Edit the limits for each file you need, or just inspect its format and size.'
				)}
			</p>
		{:else}
			<div class="reference">
				<p>{tr('Example from one application round. Checked 16 December 2026.')}</p>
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
						onchange={(e) => include(role, e.currentTarget.checked)}
					/>
					{tr(roleNames[role])}{sheet.rules[role]?.format === 'live' ? ' ' + tr('· live') : ''}
				</label>
			{/each}
			{#if sheet.preset === 'custom' && sheet.rules.photo}
				<label>
					<input
						type="checkbox"
						role="switch"
						checked={sheet.rules.photo.format === 'live'}
						onchange={(e) => livePhoto(e.currentTarget.checked)}
					/>
					{tr(formats.live)}
				</label>
			{/if}
		</fieldset>
		<p class="muted">
			{tr(
				'You don’t need every file to start. Switching requirements changes the checks, not your files.'
			)}
		</p>
		<Button variant="ghost" icon="refresh-cw" onclick={() => start()}>
			{tr('Reset checklist')}
		</Button>
	</aside>
	<div class="slots">
		<div>
			<h2 id="file-status" tabindex="-1">{tr('Check your files')}</h2>
			<p class="muted">
				{tr(
					'Choose a role for each file. Only the listed limits are checked, not identity, visual quality or acceptance.'
				)}
			</p>
		</div>
		{#if enabled.length}
			<nav class="overview" aria-label={tr('File status')}>
				{#each enabled as role (role)}
					{@const state =
						sheet.rules[role]?.format === 'live'
							? { tone: 'review', label: tr('Live photo'), action: tr(formats.live) }
							: slots[role]?.status()}
					{#if state}
						<a href="#slot-{role}" class={state.tone}>
							<span>
								<strong>{tr(roleNames[role])}</strong>
								<span class="outcome">{state.label}</span>
							</span>
							<span class="muted">{state.action}</span>
							<Icon name="arrow-down" size={16} />
						</a>
					{/if}
				{/each}
			</nav>
		{/if}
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
						<h3 id="slot-{role}" tabindex="-1">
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
					bind:this={slots[role]}
					{role}
					rule={rule ?? defaults[role]!}
					active={!!rule && rule.format !== 'live'}
					preset={sheet.preset}
					change={(r: Rule) => change(role, r)}
					sample={sample === role}
					choices={pending.filter((f) => (f.type === 'application/pdf') === (role === 'pdf'))}
					take={(file: TFile) => (pending = pending.filter((f) => f !== file))}
					showStatus={() => jump('file-status')}
				/>
			{/each}
		{/key}
		<p class="muted">
			{tr(
				'Files chosen here stay in memory, off the shelf. Download what you need before resetting or leaving.'
			)}
		</p>
	</div>
</div>

<style>
	.workspace,
	.slots,
	.setup,
	.examples,
	.overview,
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
	.examples {
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
	}
	.reuse {
		border-block: 1px solid var(--line);
		padding-block: var(--s-3);
	}
	.overview {
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
		align-items: stretch;
	}
	.overview a {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-content: start;
		gap: 4px;
		padding: var(--s-3);
		text-align: start;
		border-radius: var(--r-input);
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.overview a:hover {
		border-color: var(--accent);
	}
	.overview a > span {
		grid-column: 1;
	}
	.overview :global(svg) {
		grid-area: 1 / 2;
		color: var(--accent);
	}
	.outcome {
		display: block;
	}
	.fail .outcome {
		color: var(--danger);
	}
	.review .outcome {
		color: var(--warning);
	}
	.pass .outcome {
		color: var(--success);
	}
	@media (max-width: 620px) {
		.overview {
			grid-template-columns: minmax(0, 1fr);
		}
		.overview a {
			grid-template-columns: 1fr 0.9fr auto;
			align-items: center;
			padding-block: var(--s-2);
		}
		.overview a > span + span {
			grid-column: 2;
		}
		.overview :global(svg) {
			grid-area: 1 / 3;
		}
	}
	.workspace[hidden] {
		display: none;
	}
	.setup.review {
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
			gap: var(--s-5);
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
