<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formats, limits, type Rule } from '@tiffin/tools/lib/application';

	let { rule, change }: { rule: Rule; change: (rule: Rule) => void } = $props();
	const imageOptions = ['image', 'jpeg', 'png', 'webp'] as const;
</script>

<details>
	<summary>{tr('Edit requirements')}</summary>
	<p class="muted">
		{tr(
			'Leave unused limits blank. Set equal minimum and maximum for an exact size. Edits make this a custom checklist.'
		)}
	</p>
	{#if rule.format !== 'pdf'}
		<label>
			{tr('Required format')}
			<select
				class="input"
				value={rule.format}
				onchange={(e) => change({ ...rule, format: imageOptions[e.currentTarget.selectedIndex]! })}
			>
				{#each imageOptions as format (format)}
					<option value={format}>{tr(formats[format])}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#each limits(rule) as field (field.min)}
		<div class="pair">
			{#each [field.min, field.max] as key (key)}
				<label>
					{key === field.min ? tr('Min') : tr('Max')}
					{tr(field.label).toLowerCase()}
					{field.unit}
					<input
						class="input mono"
						type="number"
						min={field.min === 'minRatio' ? 0.0001 : 1}
						max={field.cap}
						step={field.min === 'minRatio' ? 0.0001 : 1}
						inputmode={field.min === 'minRatio' ? 'decimal' : 'numeric'}
						value={rule[key] ?? ''}
						placeholder={tr('Any')}
						oninput={(e) => {
							const input = e.currentTarget;
							change({
								...rule,
								[key]: input.value || input.validity.badInput ? input.valueAsNumber : undefined
							});
						}}
					/>
				</label>
			{/each}
		</div>
	{/each}
</details>

<style>
	details {
		font-size: var(--fs-14);
	}
	summary {
		color: var(--accent);
		font-weight: 600;
		cursor: pointer;
		padding-block: 8px;
	}
	label {
		display: grid;
		gap: 4px;
		margin-top: 8px;
		min-width: 0;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-3);
	}
	.input {
		min-width: 0;
		font-size: var(--fs-16);
	}
	@media (pointer: coarse) {
		summary {
			min-height: 44px;
		}
	}
</style>
