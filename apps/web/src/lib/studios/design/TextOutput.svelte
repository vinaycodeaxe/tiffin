<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { makeFile } from '@tiffin/tools/lib/util';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';

	let {
		name,
		text,
		label,
		format
	}: {
		name: string;
		text: string;
		label: string;
		format: 'CSS' | 'JSON' | 'TXT';
	} = $props();
	const type = { CSS: 'text/css', JSON: 'application/json', TXT: 'text/plain' };
</script>

<div class="fields">
	<label>
		{label}
		<textarea
			dir="ltr"
			class="input mono"
			rows={format === 'TXT' ? 15 : 7}
			wrap="off"
			value={text}
			readonly
			autocomplete="off"
			spellcheck="false"></textarea>
	</label>
	<div class="row">
		{#key text}
			<CopyButton {text} label={tr('Copy {format}', { format })} size="md" />
			<PrivateDownload
				file={makeFile(name, type[format], text)}
				label={tr('Download {format}', { format })}
			/>
		{/key}
	</div>
</div>

<style>
	textarea.input {
		font-family: var(--font-mono);
		line-height: 1.2;
		white-space: pre;
		overflow: auto;
	}
</style>
