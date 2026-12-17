<script lang="ts">
	import { alphabetNames, styleText, writingBytes, type Alphabet } from '@tiffin/tools/lib/writing';
	import { evaluate } from '#lib/studios/data/desk.js';
	import type { Intake } from './stills.svelte.js';
	import TextSource from './TextSource.svelte';
	import TextResult from './TextResult.svelte';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let text = $state('');
	let style = $state<Alphabet>('Bold');
	const output = $derived(evaluate(() => styleText(text, style)));
</script>

<Workspace>
	<section class="card panel" aria-label="Decorative alphabets">
		<label>
			Alphabet
			<select class="input" bind:value={style}>
				{#each alphabetNames as name (name)}
					<option value={name}>{name === 'Plain text' ? 'Plain text (restore)' : name}</option>
				{/each}
			</select>
		</label>
		<p>
			These are different Unicode characters, not fonts. Screen readers may skip them or read them
			as symbols. Use plain text for important information and search.
		</p>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label="Plain or styled text"
				value={text}
				onvalue={(value: string) => (text = value)}
				maxBytes={writingBytes}
				limitInput
			/>
			<TextResult label="Converted text" text={output.result ?? ''} name="converted.txt" />
		</div>
		{#if output.error}<p role="alert">{output.error}</p>{/if}
		<p class="hint">
			Changes individual A–Z, a–z and 0–9 characters only. Plain text restores the five styles
			listed here.
		</p>
	</section>
</Workspace>
