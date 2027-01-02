<script lang="ts">
	import type { ScanOverview } from '@tiffin/tools/security/nmap/open';
	import type { ScanSavedAs } from '#lib/engine/jobs/scans.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import FormulaGuard from '../data/FormulaGuard.svelte';
	import type { ScanDesk } from './scan-desk.svelte.js';
	import { reportWords } from './scan-words.js';

	let { desk, overview }: { desk: ScanDesk; overview: ScanOverview } = $props();
	// svelte-ignore state_referenced_locally
	let title = $state(tr('Network scan') + (overview.name ? `: ${overview.name}` : ''));
	let scripts = $state(true);
	const save = (as: ScanSavedAs) =>
		desk.save(as, reportWords(overview, title.trim() || overview.name), scripts);
</script>

<section class="card pane" aria-labelledby="scan-report">
	<h2 id="scan-report" tabindex="-1">{tr('Scan report')}</h2>
	<div class="field">
		<label for="scan-title">{tr('Title')}</label>
		<input id="scan-title" class="input" maxlength="200" bind:value={title} />
	</div>
	<label class="check">
		<input type="checkbox" bind:checked={scripts} />
		{tr('With what the scripts said')}
	</label>
	<div class="actions">
		<Button
			variant="primary"
			icon="printer"
			disabled={desk.saving.busy}
			onclick={() => save('html')}
		>
			{tr('Save as a page to print')}
		</Button>
		<Button icon="download" disabled={desk.saving.busy} onclick={() => save('md')}>
			{tr('Save as Markdown')}
		</Button>
	</div>
	<p class="hint muted">
		{tr(
			'The report has what’s worth a look, the changes if you compared two scans, and every host. The page opens in any browser, without the internet.'
		)}
	</p>
</section>
<section class="card pane" aria-labelledby="scan-tables">
	<h3 id="scan-tables">{tr('Table of all ports')}</h3>
	<div class="actions">
		<Button icon="download" disabled={desk.saving.busy} onclick={() => save('csv')}>
			{tr('Save as CSV')}
		</Button>
		<Button icon="download" disabled={desk.saving.busy} onclick={() => save('xlsx')}>
			{tr('Save for Excel')}
		</Button>
	</div>
	<FormulaGuard bind:checked={desk.safe} />
</section>

<style>
	.field {
		display: grid;
		gap: var(--s-1);
		max-width: 36rem;
	}
	.field label {
		font-size: var(--fs-14);
		font-weight: 550;
	}
</style>
