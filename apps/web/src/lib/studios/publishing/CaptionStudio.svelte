<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatCaption, writingBytes, type Spacing } from '@tiffin/tools/lib/writing';
	import type { Intake } from './stills.svelte.js';
	import TextSource from './TextSource.svelte';
	import TextResult from './TextResult.svelte';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let text = $state('');
	let spacing = $state<Spacing>('keep');
	let readable = $state(true);
	let dedupe = $state(true);
	const output = $derived(formatCaption(text, spacing, readable, dedupe));
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Format a caption')}>
		<div class="pair">
			<label>
				{tr('Line spacing')}
				<select class="input" bind:value={spacing}>
					<option value="keep">{tr('Keep line breaks')}</option>
					<option value="compact">{tr('Remove blank lines')}</option>
					<option value="spaced">{tr('Blank line between lines')}</option>
				</select>
			</label>
			<div>
				<label class="check">
					<input type="checkbox" bind:checked={readable} />{tr('Make hashtags readable')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={dedupe} />{tr('Remove duplicate hashtags')}
				</label>
			</div>
		</div>
		<p class="hint">
			{tr(
				'Extra spaces are trimmed. Start tags after whitespace and mark words with underscores or capitals: #river_walk becomes #RiverWalk. Repeats ignore case.'
			)}
		</p>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label={tr('Original caption')}
				value={text}
				onvalue={(value: string) => (text = value)}
				maxBytes={writingBytes}
				limitInput
			/>
			<TextResult label={tr('Formatted caption')} text={output.text} name="caption.txt" />
		</div>
		<p role="status">
			{tr('Duplicate hashtags removed: {removed}. Nothing is posted.', { removed: output.removed })}
		</p>
	</section>
</Workspace>
