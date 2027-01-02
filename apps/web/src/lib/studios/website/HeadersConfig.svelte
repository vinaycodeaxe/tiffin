<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Report } from '@tiffin/tools/security/headers/check';
	import {
		planHeaders,
		SERVERS,
		SERVICES,
		writeConfig,
		type Server
	} from '@tiffin/tools/security/headers/config';
	import type { Loaded } from '@tiffin/tools/security/headers/read';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { studioDownloads } from '../downloads';

	let { report, loaded, host }: { report: Report | null; loaded: Loaded[]; host: string } =
		$props();

	const downloads = studioDownloads();
	let server = $state<Server>('nginx');
	let services = $state<string[]>([]);
	let subdomains = $state(false);
	let features = $state(false);
	let reportOnly = $state(true);

	const target = $derived(SERVERS.find((s) => s.id === server)!);
	const plan = $derived(
		planHeaders(report, { services, loaded, subdomains, features, reportOnly })
	);
	const text = $derived(writeConfig(server, plan, host || undefined));
	/** A policy of one's own that's fine stays, and there's nothing to choose for it. */
	const builds = $derived(
		plan.headers.some(([, value]) => value.startsWith("default-src 'self'; script-src 'self'"))
	);
</script>

<section class="card panel" aria-labelledby="config-h">
	<h2 id="config-h">{tr('Settings for your server')}</h2>
	<label class="server">
		{tr('What runs your site')}
		<select class="input" bind:value={server}>
			{#each SERVERS as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
		</select>
	</label>
	{#if builds}
		<fieldset>
			<legend>{tr('What your pages use')}</legend>
			{#if loaded.length}
				<p class="hint">
					{tr('What the page in your recording loaded is allowed already.')}
				</p>
			{/if}
			<div class="services">
				{#each SERVICES as s (s.id)}
					<label class="check">
						<input type="checkbox" value={s.id} bind:group={services} />
						{s.name}
					</label>
				{/each}
			</div>
		</fieldset>
	{/if}
	<div class="services wide">
		<label class="check">
			<input type="checkbox" bind:checked={features} />
			{tr('It asks for the camera, the microphone or the location')}
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={subdomains} />
			{tr('All its subdomains have HTTPS')}
		</label>
		{#if builds}
			<label class="check">
				<input type="checkbox" bind:checked={reportOnly} />
				{tr('The policy only reports at first')}
			</label>
		{/if}
	</div>
	{#if server !== 'nginx'}
		<p class="hint">
			{tr('If you already have a file named {name}, add these lines to it.', { name: target.file })}
		</p>
	{/if}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<pre class="tile" dir="ltr" role="region" tabindex="0" aria-label={target.file}><code>{text}</code
		></pre>
	<div class="row">
		<CopyButton {text} size="md" variant="primary" label={tr('Copy')} />
		<Button
			variant="ghost"
			icon="download"
			onclick={() => downloads.save(makeFile(target.file, target.type, text))}
		>
			{tr('Download {name}', { name: target.file })}
		</Button>
	</div>
	{#if plan.nonce}
		<p class="hint">
			{tr(
				'Your Content-Security-Policy has a nonce, which is new for every answer. So the program that makes the page has to send it, and these settings leave it out.'
			)}
		</p>
	{/if}
	{#if builds}
		<ul class="hint">
			{#if reportOnly}
				<li>
					{tr(
						'Use your site for a while with the browser’s developer tools open. The console shows what the policy would block. Allow what belongs to you, then untick “The policy only reports at first”.'
					)}
				</li>
			{/if}
			<li>
				{tr(
					'The policy blocks scripts that are written into the page. The console shows a hash for each of them, which you can add to script-src.'
				)}
			</li>
		</ul>
	{/if}
</section>

<style>
	.server {
		max-width: 22rem;
	}
	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-weight: 550;
	}
	.services {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 148px), 1fr));
		gap: 0 var(--s-4);
	}
	.services.wide {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
	}
	pre {
		max-height: 60vh;
		margin: 0;
		overflow: auto;
		font: var(--fs-14) / 1.6 var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	ul {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.2em;
	}
</style>
