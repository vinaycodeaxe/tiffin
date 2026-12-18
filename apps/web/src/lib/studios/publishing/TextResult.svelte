<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { makeFile } from '@tiffin/tools/lib/util';
	import PrivateDownload from '#lib/studios/PrivateDownload.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { label, text, name }: { label: string; text: string; name: string } = $props();
</script>

<div class="fields">
	<label>
		{label}
		<textarea
			dir="auto"
			class="input"
			rows="9"
			value={text}
			readonly
			autocomplete="off"
			spellcheck="false"></textarea>
	</label>
	{#if text}
		<div class="row">
			{#key text}
				<CopyButton {text} label={tr('Copy result')} size="md" />
				<PrivateDownload file={makeFile(name, 'text/plain', text)} label={tr('Download TXT')} />
			{/key}
		</div>
	{/if}
</div>
