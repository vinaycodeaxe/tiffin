<script lang="ts">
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
	<section class="card panel" aria-label="Format a caption">
		<div class="pair">
			<label>
				Line spacing
				<select class="input" bind:value={spacing}>
					<option value="keep">Keep line breaks</option>
					<option value="compact">Remove blank lines</option>
					<option value="spaced">Blank line between lines</option>
				</select>
			</label>
			<div>
				<label class="check">
					<input type="checkbox" bind:checked={readable} />Make hashtags readable
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={dedupe} />Remove duplicate hashtags
				</label>
			</div>
		</div>
		<p class="hint">
			Extra spaces are trimmed. Start tags after whitespace and mark words with underscores or
			capitals: #river_walk becomes #RiverWalk. Repeats ignore case.
		</p>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label="Original caption"
				value={text}
				onvalue={(value: string) => (text = value)}
				maxBytes={writingBytes}
				limitInput
			/>
			<TextResult label="Formatted caption" text={output.text} name="caption.txt" />
		</div>
		<p role="status">Duplicate hashtags removed: {output.removed}. Nothing is posted.</p>
	</section>
</Workspace>
