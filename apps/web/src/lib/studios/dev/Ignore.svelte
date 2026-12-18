<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ignoreTemplates, ignoreFile, type Template } from '@tiffin/tools/lib/changes';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import TextSource from '../publishing/TextSource.svelte';
	import type { Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';

	let { takeFiles, accept }: Intake = $props();
	const choices = Object.keys(ignoreTemplates) as Template[];
	let selected = $state<Template[]>([]);
	let extra = $state('');
	const result = $derived(preview(() => ignoreFile(selected, extra)));
</script>

<Workspace>
	<div class="pair">
		<section class="card panel" aria-label={tr('Ignore templates')}>
			<div class="row between">
				<h2>{tr('Templates')}</h2>
				<Button size="sm" variant="ghost" onclick={() => (selected = [])}>
					{tr('Clear templates')}
				</Button>
			</div>
			<div class="row">
				{#each choices as name (name)}
					<label class="check">
						<input type="checkbox" value={name} bind:group={selected} />{name === 'Editor backups'
							? tr('Editor backups')
							: name}
					</label>
				{/each}
			</div>
			<TextSource
				{takeFiles}
				{accept}
				label={tr('Additional rules (optional)')}
				value={extra}
				onvalue={(value: string) => (extra = value)}
				maxBytes={32_000}
				limitInput
			/>
		</section>
		<section class="card panel" aria-label={tr('Ignore file review')}>
			<h2>{tr('Review before saving')}</h2>
			<p class="hint">
				{tr(
					'Overlapping template lines appear once. Your own rules stay in order at the end, including repetitions and ! exceptions. Already tracked files are not affected.'
				)}
			</p>
			{#if result.ok}
				<label>
					{tr('.gitignore preview')}
					<textarea
						dir="ltr"
						class="input"
						rows="15"
						value={result.value}
						readonly
						autocomplete="off"
						spellcheck="false"
						placeholder={tr('Choose a template or enter rules')}></textarea>
				</label>
				{#if result.value}
					<p class="hint">
						{tr(
							'Some browsers remove the leading dot or add .txt. If so, rename the downloaded file to'
						)} <code> .gitignore </code>.
					</p>
					<div class="row">
						{#key result.value}
							<PrivateDownload
								file={makeFile('.gitignore', 'text/plain', result.value)}
								label={tr('Download .gitignore')}
							/>
							<CopyButton text={result.value} label={tr('Copy rules')} />
						{/key}
					</div>
				{/if}
			{:else}
				<p role="alert">{tr(result.error)}</p>
			{/if}
		</section>
	</div>
</Workspace>
