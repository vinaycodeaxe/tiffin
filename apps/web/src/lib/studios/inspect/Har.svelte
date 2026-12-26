<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { formatBytes, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import {
		cleanedName,
		HAR_GROUPS,
		HAR_LIMIT,
		sampleHar,
		tooLarge,
		type HarReport
	} from '@tiffin/tools/security/har';
	import { keepFocus } from '#lib/focus.js';
	import { GuardedWorker } from '#lib/guarded-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import PrivacyPanel from '../PrivacyPanel.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import type { HarRequest, HarResponse } from './har.worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const runner = new GuardedWorker<HarRequest, HarResponse>(
		() => new Worker(new URL('./har.worker.ts', import.meta.url), { type: 'module', name: 'har' }),
		{ limit: 180_000 }
	);
	let source = $state.raw<TFile | null>(null);
	let responses = $state(true);
	/** Header and field names, and exact text, that someone asked to remove as well. */
	let names = $state.raw<string[]>([]);
	let phrases = $state.raw<string[]>([]);
	let result = $state.raw<{ file: TFile; report: HarReport } | null>(null);
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let find = $state('');
	let left = $state<{ text: string; count: number } | null>(null);
	/** A recording can have thousands of names, so long lists open in steps. This is how many each list shows. */
	const PAGE = 200;
	let shown = $state<Record<string, number>>({});
	let current = 0;
	let rest = $state<HTMLHeadingElement>();

	function clear(message: UiMessage = '') {
		current++;
		runner.dispose();
		source = result = null;
		responses = true;
		names = phrases = [];
		shown = {};
		busy = false;
		find = '';
		left = null;
		error = message;
	}
	onDestroy(clear);

	function open(file: TFile) {
		clear();
		if (file.blob.size > HAR_LIMIT) {
			error = tooLarge().detail;
			return;
		}
		source = file;
		void clean();
	}
	async function clean() {
		if (!source) return;
		const id = ++current;
		const { blob, name } = source;
		busy = true;
		error = '';
		left = null;
		const outcome = await runner.run((id) => ({
			id,
			type: 'clean',
			source: blob,
			options: { responses, names, phrases }
		}));
		if (id !== current) return;
		busy = false;
		if (outcome.status === 'done' && outcome.response.type === 'cleaned') {
			const { report, blob } = outcome.response;
			result = { report, file: { name: cleanedName(name), type: 'application/har+json', blob } };
			return;
		}
		result = null;
		error =
			outcome.status === 'done' && outcome.response.type === 'failed'
				? outcome.response.error
				: outcome.status === 'timeout'
					? uiLabel('This recording took too long to clean. Record fewer pages and try again.')
					: uiLabel('Could not clean this file. Save the recording again.');
	}
	async function count() {
		if (busy) return;
		const text = find.trim();
		const outcome = await runner.run((id) => ({ id, type: 'count', find: text }));
		if (outcome.status === 'done' && outcome.response.type === 'counted')
			left = { text, count: outcome.response.count };
	}
	const asked = $derived([...names, ...phrases]);
	/** Clean again without this. Its button goes away, so focus moves to the next one, or back to the heading. */
	async function remove(kind: 'name' | 'text', value: string, button: HTMLElement) {
		if (asked.includes(value)) return;
		const list = button.closest('ul');
		const buttons = () => (list?.isConnected ? [...list.querySelectorAll('button')] : []);
		const at = buttons().findIndex((b) => b === button);
		if (kind === 'name') names = [...names, value];
		else phrases = [...phrases, value];
		await clean();
		await keepFocus(() => buttons()[Math.min(at, buttons().length - 1)] ?? rest);
	}
	/** The button goes away after the last step, so focus moves to the first new name that can be removed. */
	async function more(list: string, button: HTMLElement) {
		const details = button.closest('details');
		const from = shown[list] ?? PAGE;
		shown[list] = from + PAGE;
		await keepFocus(
			() =>
				details?.querySelectorAll('li')[from]?.querySelector('button') ??
				details?.querySelector('summary'),
			{ preventScroll: true }
		);
	}
	const total = $derived(
		result?.report.removed.reduce(
			(sum, group) => sum + group.items.reduce((n, item) => n + item.count, 0),
			0
		) ?? 0
	);
</script>

{#snippet unshown(list: string, length: number)}
	{@const hidden = length - (shown[list] ?? PAGE)}
	{#if hidden > 0}
		<Button
			size="sm"
			variant="ghost"
			onclick={(e: MouseEvent) => more(list, e.currentTarget as HTMLElement)}
		>
			{tr('Show {PAGE} more of {value}…', { PAGE: Math.min(PAGE, hidden), value: hidden })}
		</Button>
	{/if}
{/snippet}

<PrivacyPanel
	label={tr('Clean a network recording')}
	onclear={source || error ? () => clear() : undefined}
>
	<PrivateFile
		{takeFiles}
		variant={source ? 'compact' : 'hero'}
		main={!source || !!error}
		title={source ? tr('Choose another file') : tr('Add a {formats} file', { formats: 'HAR' })}
		hint={tr('Up to {limit}. Nothing is uploaded or saved.', { limit: formatBytes(HAR_LIMIT) })}
		accept={['.har', '.json', 'application/har+json', 'application/json']}
		onfile={open}
		onreject={(message: string) => clear(message)}
		onsample={source
			? undefined
			: () =>
					open({
						name: 'example.har',
						type: 'application/har+json',
						blob: new Blob([sampleHar()], { type: 'application/har+json' })
					})}
	/>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if source}
		<label class="choice">
			<input
				type="checkbox"
				bind:checked={() => responses, (v) => ((responses = v), void clean())}
			/>
			<span>
				{tr('Also remove what the websites sent back')}
				<small class="muted">
					{tr(
						'Safest. Pages and answers often contain names, orders and tokens. Turn this off only if someone needs them, and check the file well.'
					)}
				</small>
			</span>
		</label>
	{/if}
	<!-- Earlier results stay while cleaning again, so the page doesn't jump. -->
	{#if source && (busy || result)}
		<h2>{tr('What was removed')}</h2>
		<p role="status">
			{#if busy}
				{tr('Cleaning {name}…', { name: source.name })}
			{:else if result}
				{tr(
					'Values removed: {total}. Requests: {entries}. Sites: {sites}. Only names are shown here.',
					{
						total,
						entries: result.report.entries,
						sites: result.report.sites
					}
				)}
			{/if}
		</p>
	{/if}
	{#if result}
		{@const { report, file } = result}
		{#if report.removed.length}
			<ul class="groups">
				{#each report.removed as group (group.group)}
					<li>
						<details open={group.items.length <= 8}>
							<summary>
								{tr(HAR_GROUPS[group.group])}
								<span class="muted">
									{group.items.reduce((n, item) => n + item.count, 0)}
								</span>
							</summary>
							<ul class="names">
								{#each group.items.slice(0, shown[group.group] ?? PAGE) as item (item.name)}
									<li>
										{#if item.own}{tr(item.name)}{:else}<code>{item.name}</code>{/if}
										<span class="muted">× {item.count}</span>
									</li>
								{/each}
							</ul>
							{@render unshown(group.group, group.items.length)}
						</details>
					</li>
				{/each}
			</ul>
		{/if}

		<p class="caution">
			<Icon name="triangle-exclamation-point" size={18} />
			<span>
				{tr(
					'Automatic cleaning can miss secrets, such as short codes in addresses, page titles and text. Check the file yourself before sharing it.'
				)}
			</span>
		</p>
		<h2 tabindex="-1" bind:this={rest}>{tr('Search what’s left')}</h2>
		<form
			class="task-actions"
			onsubmit={(e) => {
				e.preventDefault();
				void count();
			}}
		>
			<input
				class="input"
				type="search"
				autocomplete="off"
				spellcheck="false"
				autocapitalize="off"
				pattern="\s*\S.+\S\s*"
				title={tr('At least 3 characters')}
				maxlength="200"
				required
				aria-label={tr('Your name, email or number')}
				placeholder={tr('Your name, email or number')}
				bind:value={find}
			/>
			<Button type="submit" icon="search" disabled={busy}>{tr('Search')}</Button>
		</form>
		{#if left}
			<div class="task-actions">
				<p role="status">
					{left.count
						? tr('“{text}” is still in the file. Times found: {count}', {
								text: left.text,
								count: left.count
							})
						: tr('“{text}” wasn’t found in the cleaned file.', { text: left.text })}
				</p>
				{#if left.count}
					{@const { text } = left}
					<Button
						size="sm"
						icon="eraser"
						onclick={(e: MouseEvent) => {
							find = '';
							void remove('text', text, e.currentTarget as HTMLElement);
						}}
					>
						{tr('Remove it everywhere')}
					</Button>
				{/if}
			</div>
		{/if}
		{#if report.files}
			<p class="muted">
				{tr(
					'Pictures and other files that websites sent are still in the recording. They can’t be searched, so look at them yourself.'
				)}
			</p>
		{/if}

		{#each [{ list: report.kept.emails, title: uiLabel('Email addresses still in the file'), kind: 'text' as const }, { list: report.kept.headers, title: uiLabel('Unusual headers still in the file'), kind: 'name' as const }, { list: report.kept.fields, title: uiLabel('Address fields still in the file'), kind: 'name' as const }, { list: report.kept.paths, title: uiLabel('IDs and codes in addresses still in the file'), kind: 'name' as const }] as kept (kept.title)}
			{#if kept.list.length}
				<details>
					<summary>{tr(kept.title)} <span class="muted">{kept.list.length}</span></summary>
					<ul class="review-list">
						{#each kept.list.slice(0, shown[kept.title] ?? PAGE) as item (item.name)}
							<li class="review-row">
								<span><code>{item.name}</code> <span class="muted">× {item.count}</span></span>
								<Button
									size="sm"
									variant="ghost"
									aria-label={tr('Remove {name}', { name: item.name })}
									busy={busy && asked.includes(item.name)}
									onclick={(e: MouseEvent) =>
										remove(kept.kind, item.name, e.currentTarget as HTMLElement)}
								>
									{tr('Remove')}
								</Button>
							</li>
						{/each}
					</ul>
					{@render unshown(kept.title, kept.list.length)}
				</details>
			{/if}
		{/each}

		<PrivateDownload
			{file}
			disabled={busy}
			label={tr('Download cleaned file ({size})', { size: formatBytes(file.blob.size) })}
		/>
		<p class="muted">
			{tr(
				'The file you chose isn’t changed. If you shared it before, sign out of those sites and change any passwords in it.'
			)}
		</p>
	{/if}
</PrivacyPanel>

<style>
	.choice {
		display: flex;
		align-items: flex-start;
		gap: var(--s-3);
		font-weight: 600;
		cursor: pointer;
	}
	.choice input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	small {
		display: block;
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.groups,
	.names {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.groups > li {
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.names {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		padding-bottom: var(--s-2);
	}
	summary {
		min-height: 40px;
		padding: var(--s-2) 0;
		font-weight: 600;
		cursor: pointer;
	}
	.caution {
		display: flex;
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid var(--warning);
		border-radius: var(--r-input);
	}
	.caution :global(svg) {
		flex: none;
		color: var(--warning);
	}
	form .input {
		flex: 1 1 14rem;
	}
</style>
