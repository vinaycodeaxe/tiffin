<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { placeholderCopy } from '@tiffin/tools/lib/writing';
	import { evaluate } from '#lib/studios/data/desk.js';
	import Button from '#lib/ui/Button.svelte';
	import type { Intake } from './stills.svelte.js';
	import TextResult from './TextResult.svelte';
	import Workspace from './Workspace.svelte';

	let { takeFiles }: Intake = $props();
	let words = $state(120);
	let paragraphs = $state(3);
	let text = $state('');
	let error = $state<UiMessage>('');

	onMount(() => {
		if (takeFiles().length) error = 'This generator does not read files. Choose counts instead.';
	});

	function clear() {
		text = error = '';
	}

	function generate() {
		const checked = evaluate(() => placeholderCopy(words, paragraphs));
		text = checked.result ?? '';
		error = checked.error;
	}
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Generate sample text')}>
		<div class="pair">
			<div class="fields">
				<label>
					{tr('Total words')}
					<input
						class="input"
						type="number"
						inputmode="numeric"
						min="1"
						max="3000"
						bind:value={words}
						oninput={clear}
					/>
				</label>
				<label>
					{tr('Paragraphs')}
					<input
						class="input"
						type="number"
						inputmode="numeric"
						min="1"
						max="50"
						bind:value={paragraphs}
						oninput={clear}
					/>
				</label>
				<p class="hint">
					{tr(
						'1–3,000 words, divided evenly across 1–50 paragraphs. The fictional scenes repeat in longer samples.'
					)}
				</p>
				<div class="row">
					<Button variant="primary" onclick={generate}>{tr('Generate copy')}</Button>
					<Button variant="ghost" icon="x" onclick={clear}>{tr('Clear')}</Button>
				</div>
				{#if error}<p role="alert">{tr(error)}</p>{/if}
			</div>
			<TextResult label={tr('Placeholder text')} {text} name="placeholder.txt" />
		</div>
	</section>
</Workspace>
