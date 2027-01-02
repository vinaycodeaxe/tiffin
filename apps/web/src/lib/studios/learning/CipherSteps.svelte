<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		methodFor,
		methods,
		startSettings,
		type Step
	} from '@tiffin/tools/security/cipher/methods';
	import Button from '#lib/ui/Button.svelte';
	import CipherKey from './CipherKey.svelte';
	import { nameOf } from './cipher-names';

	/** What was done to a text, step by step. Every step can be changed, taken out, or followed by another one. */
	interface Props {
		steps: Step[];
		way: 'decode' | 'encode';
		/** The step that can't read what it gets. */
		stuck?: number;
		/** The letters in the text before each step. */
		letters: string[];
	}
	let { steps = $bindable(), way, stuck, letters }: Props = $props();
	const uid = $props.id();
	const groups = [
		{ label: 'Ciphers', list: methods.filter(({ group }) => group === 'cipher') },
		{ label: 'Letters as signs', list: methods.filter(({ group }) => group === 'code') },
		{ label: 'Numbers and encodings', list: methods.filter(({ group }) => group === 'base') }
	];
	const caption = (setting: { label?: string; name?: string }) =>
		setting.label ? tr(setting.label) : (setting.name ?? '');

	const change = (at: number, next: Step) =>
		(steps = steps.map((step, i) => (i === at ? next : step)));
	const set = (at: number, id: string, value: string | number | boolean) =>
		change(at, { ...steps[at]!, settings: { ...steps[at]!.settings, [id]: value } });
	const choose = (at: number, id: string) =>
		change(at, { id, settings: startSettings(methodFor(id)) });
	const within = ({ min, max }: { min: number; max: number }, value: unknown) =>
		Math.min(max, Math.max(min, Math.trunc(Number(value)) || 0));
</script>

<ol>
	{#each steps as step, at (at)}
		{@const method = methodFor(step.id)}
		{@const settings = method.settings?.filter((setting) => (setting.way ?? way) === way) ?? []}
		<li class="tile">
			<div class="head">
				<select
					class="input"
					aria-label={tr('Step {step} of {count}', { step: at + 1, count: steps.length })}
					bind:value={() => step.id, (id: string) => choose(at, id)}
				>
					{#each groups as { label, list } (label)}
						<optgroup label={tr(label)}>
							{#each list as { id, title, name } (id)}
								<option value={id}>{title ? tr(title) : name}</option>
							{/each}
						</optgroup>
					{/each}
				</select>
				<Button
					size="sm"
					variant="ghost"
					icon="x"
					aria-label="{tr('Remove step')}: {nameOf(step)}"
					onclick={() => (steps = steps.filter((_, i) => i !== at))}
				/>
			</div>
			{#if settings.length}
				<div class="settings">
					{#each settings as setting (setting.id)}
						{@const value = step.settings[setting.id]}
						{@const id = `${uid}-${at}-${setting.id}`}
						{#if setting.kind === 'switch'}
							<label class="check">
								<input
									type="checkbox"
									bind:checked={() => !!value, (on: boolean) => set(at, setting.id, on)}
								/>
								<span>{caption(setting)}</span>
							</label>
						{:else if setting.kind === 'alphabet'}
							<div class="wide">
								<CipherKey
									{way}
									used={letters[at]}
									bind:alphabet={() => String(value), (next: string) => set(at, setting.id, next)}
								/>
							</div>
						{:else}
							<label for={id} class:number={setting.kind === 'number'}>
								{caption(setting)}
								{#if setting.kind === 'number'}
									<input
										{id}
										class="input"
										type="number"
										inputmode="numeric"
										min={setting.min}
										max={setting.max}
										value={Number(value)}
										oninput={({ currentTarget: { valueAsNumber: next } }) => {
											// Half a number isn't corrected while somebody types it.
											if (within(setting, next) === next) set(at, setting.id, next);
										}}
										onchange={({ currentTarget: field }) => {
											const next = field.value ? within(setting, field.value) : Number(value);
											set(at, setting.id, next);
											field.value = String(next);
										}}
									/>
								{:else if setting.kind === 'choice'}
									<select
										{id}
										class="input"
										bind:value={() => String(value), (next: string) => set(at, setting.id, next)}
									>
										{#each setting.options as option (option.value)}
											<option value={option.value}>{caption(option)}</option>
										{/each}
									</select>
								{:else}
									<input
										{id}
										class="input mono"
										dir="ltr"
										autocomplete="off"
										autocapitalize="off"
										autocorrect="off"
										spellcheck="false"
										maxlength="200"
										bind:value={() => String(value), (next: string) => set(at, setting.id, next)}
									/>
								{/if}
							</label>
						{/if}
					{/each}
				</div>
			{/if}
			{#if stuck === at}
				<p role="alert">{tr('This step can’t use the text or the key that it gets.')}</p>
			{/if}
			<details>
				<summary>{tr('How it works')}</summary>
				<p>{tr(method.body)}</p>
			</details>
		</li>
	{/each}
</ol>
<div>
	<Button
		size="sm"
		icon="plus"
		onclick={() => (steps = [...steps, { id: 'caesar', settings: { places: 13 } }])}
	>
		{tr('Add a step')}
	</Button>
</div>

<style>
	ol {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	.head {
		display: flex;
		gap: var(--s-2);
		align-items: center;
	}
	.head select {
		flex: 1;
		min-width: 0;
	}
	.settings {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
		align-items: end;
	}
	.settings > label:not(.check) {
		flex: 1 1 160px;
	}
	.settings > .number {
		flex: 0 1 110px;
	}
	.wide {
		display: grid;
		flex-basis: 100%;
		gap: var(--s-2);
	}
	.mono {
		font-family: var(--font-mono);
	}
	details p {
		margin-top: var(--s-1);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	summary {
		min-height: 32px;
		padding-top: 6px;
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
	}
</style>
