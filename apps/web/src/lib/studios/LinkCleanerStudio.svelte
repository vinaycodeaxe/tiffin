<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { cleanLink } from '@tiffin/tools/security/clean-link';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';

	let input = $state('');
	let selected = $state<number[]>([]);
	const result = $derived(cleanLink(input, selected));

	function edit(text: string) {
		input = text;
		selected = [];
	}
</script>

<PrivacyPanel label={tr('Clean a link')} onclear={() => edit('')}>
	<label class="task-field">
		{tr('Original link')}
		<textarea
			dir="auto"
			class="input"
			rows="3"
			placeholder="https://example.org/article?utm_source=letter"
			value={input}
			oninput={(e) => edit(e.currentTarget.value)}
			autocomplete="off"
			spellcheck="false"
			autocapitalize="off"
			autocorrect="off"></textarea>
	</label>
	<p class="muted">
		{tr(
			'Links stay as text. Tiffin never visits them. Do not change access, payment or signed links.'
		)}
	</p>
	{#if result.fields.length}
		<h2>{tr('Fields to remove')}</h2>
		<ul class="review-list">
			{#each result.fields as field (field.index)}
				<li>
					<label class="review-row">
						<input type="checkbox" bind:group={selected} value={field.index} />
						<span>
							{tr('Field {value} ·', { value: field.index + 1 })} <code>{field.raw}</code>
						</span>
					</label>
				</li>
			{/each}
		</ul>
	{/if}
	<p role="status">
		{tr(result.reason) ||
			(input
				? tr('{count} selected for removal. Other fields and the fragment stay unchanged.', {
						count: selected.length
					})
				: tr('Enter one HTTP or HTTPS link.'))}
	</p>
	{#if input}
		<label class="task-field">
			{selected.length ? tr('Cleaned link') : tr('Unchanged link')}
			<textarea dir="auto" class="input" rows="3" readonly value={result.output} spellcheck="false"
			></textarea>
		</label>
		{#if selected.length}
			<div class="task-actions">
				{#key result.output}<CopyButton
						text={result.output}
						label={tr('Copy cleaned link')}
						variant="primary"
						size="md"
					/>{/key}
			</div>
		{/if}
	{/if}
</PrivacyPanel>

<style>
	li label {
		cursor: pointer;
	}
	label span {
		flex: 1;
		min-width: 0;
	}
	input {
		width: 24px;
		height: 24px;
		accent-color: var(--accent);
	}
</style>
