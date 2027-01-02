<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { zipOf, type MadeFile } from '@tiffin/tools/security/pki/order';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';

	/** `zip` is the name for all of them together. Without one, the first file is what matters most. */
	let { files, zip }: { files: MadeFile[]; zip?: string } = $props();

	const downloads = studioDownloads();
	const icon = (f: MadeFile) =>
		f.secret ? 'key-round' : f.name.endsWith('.crt') ? 'file-badge' : 'file-text';
	const save = (f: MadeFile) => downloads.save(makeFile(f.name, f.type, f.text));
	const saveAll = async () =>
		downloads.save(makeFile(`${zip}.zip`, 'application/zip', await zipOf(files)));
</script>

<p>{tr('Save them now. They’re gone when you leave this page.')}</p>
<ul>
	{#each files as f, i (f.name)}
		<li>
			<span class="sign"><Icon name={icon(f)} size={20} /></span>
			<div class="what">
				<p>
					<strong class="mono" dir="ltr">{f.name}</strong>
					{#if f.secret}<Chip tone="warning">{tr('Keep it secret')}</Chip>{/if}
				</p>
				<p class="hint">{tr(f.use)}</p>
			</div>
			<div class="row">
				<Button
					size="sm"
					variant={zip || i ? 'secondary' : 'primary'}
					icon="download"
					aria-label={tr('Download {name}', { name: f.name })}
					onclick={() => save(f)}
				>
					{tr('Download')}
				</Button>
				<CopyButton
					text={f.text}
					variant="ghost"
					ariaLabel={tr('Copy {label}', { label: f.name })}
				/>
			</div>
		</li>
	{/each}
</ul>
{#if zip}
	<div class="row">
		<Button variant="primary" icon="download" onclick={saveAll}>{tr('Download all as ZIP')}</Button>
	</div>
{/if}

<style>
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-2) var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.sign {
		align-self: start;
		color: var(--muted);
	}
	.what p:first-child {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
	}
	.what strong {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	li .row {
		grid-column: 2;
	}
	@media (width >= 720px) {
		li {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}
		li .row {
			grid-column: auto;
		}
	}
</style>
