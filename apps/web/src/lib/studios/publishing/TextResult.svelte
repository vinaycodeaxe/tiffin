<script lang="ts">
	import { makeFile } from '@tiffin/tools/lib/util';
	import PrivateDownload from '#lib/studios/PrivateDownload.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { label, text, name }: { label: string; text: string; name: string } = $props();
</script>

<div class="fields">
	<label>
		{label}
		<textarea class="input" rows="9" value={text} readonly autocomplete="off" spellcheck="false"
		></textarea>
	</label>
	{#if text}
		<div class="row">
			{#key text}
				<CopyButton {text} label="Copy result" size="md" />
				<PrivateDownload file={makeFile(name, 'text/plain', text)} label="Download TXT" />
			{/key}
		</div>
	{/if}
</div>
