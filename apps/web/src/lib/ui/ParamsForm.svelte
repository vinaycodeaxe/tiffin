<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { paramActive, type Json, type ParamSpec, type Params, type ToolMeta } from '@tiffin/core';
	import Icon from './Icon.svelte';

	interface Props {
		specs: ParamSpec[];
		values: Params;
		/** The tool's one-tap settings. */
		quick?: ToolMeta['quick'];
		/** Hide secrets in recipe-builder contexts. */
		hideSecrets?: boolean;
		/** Keep live previews current while entering numbers, before blur or Run. */
		live?: boolean;
		idPrefix?: string;
		compact?: boolean;
		/** “More options” is open. */
		more?: boolean;
	}
	let {
		specs,
		values = $bindable(),
		quick,
		hideSecrets = false,
		live = false,
		idPrefix = 'p',
		compact = false,
		more = $bindable(false)
	}: Props = $props();
	let reveal = $state<Record<string, boolean>>({});

	const visible = $derived(
		specs.filter((s) => !s.hidden && paramActive(s, values) && !(hideSecrets && s.secret))
	);
	const basic = $derived(visible.filter((s) => !s.advanced));
	const advanced = $derived(visible.filter((s) => s.advanced));

	function set(id: string, v: Json) {
		values = { ...values, [id]: v };
	}

	/** Typing the same settings marks the choice too. */
	const chosen = (params: Params) =>
		Object.entries(params).every(([id, v]) => String(values[id]) === String(v));
</script>

{#snippet field(s: ParamSpec)}
	{@const id = `${idPrefix}-${s.id}`}
	<div class="field" class:inline={s.type === 'boolean'}>
		{#if s.type === 'boolean'}
			<label class="switch" for={id}>
				<input
					{id}
					type="checkbox"
					role="switch"
					checked={!!values[s.id]}
					onchange={(e) => set(s.id, e.currentTarget.checked)}
				/>
				<span class="track" aria-hidden="true"><span class="knob"></span></span>
				<span>{tr(s.label)}</span>
			</label>
		{:else}
			<label for={id}>
				{tr(s.label)}
				{#if (s.type === 'range' || s.type === 'number') && s.unit}<span class="unit mono">
						{s.unit}
					</span>{/if}
			</label>
			{#if s.type === 'select'}
				{#if s.options.length <= 4 && !compact}
					<div class="segmented" role="radiogroup" aria-label={tr(s.label)}>
						{#each s.options as o (o.value)}
							<button
								type="button"
								role="radio"
								aria-checked={values[s.id] === o.value}
								class:on={values[s.id] === o.value}
								onclick={() => set(s.id, o.value)}
							>
								{tr(o.label)}
							</button>
						{/each}
					</div>
				{:else}
					<select
						{id}
						class="input"
						value={String(values[s.id] ?? s.default)}
						onchange={(e) => set(s.id, e.currentTarget.value)}
					>
						{#each s.options as o (o.value)}<option value={o.value}>{tr(o.label)}</option>{/each}
					</select>
				{/if}
			{:else if s.type === 'range'}
				<div class="range">
					<input
						{id}
						type="range"
						min={s.min}
						max={s.max}
						step={s.step ?? 1}
						value={Number(values[s.id] ?? s.default)}
						oninput={(e) => set(s.id, Number(e.currentTarget.value))}
					/>
					<output class="mono" for={id}>{values[s.id] ?? s.default}{s.unit ?? ''}</output>
				</div>
			{:else if s.type === 'number'}
				<input
					{id}
					class="input mono"
					type="number"
					inputmode="decimal"
					min={s.min}
					max={s.max}
					step={s.step ?? 1}
					value={live ? String(values[s.id] ?? s.default) : Number(values[s.id] ?? s.default)}
					oninput={live ? (e) => set(s.id, e.currentTarget.value) : undefined}
					onchange={live ? undefined : (e) => set(s.id, Number(e.currentTarget.value))}
				/>
			{:else if s.type === 'color'}
				<div class="color">
					<input
						{id}
						type="color"
						value={String(values[s.id] ?? s.default)}
						oninput={(e) => set(s.id, e.currentTarget.value)}
					/>
					<span class="mono" dir="ltr">{values[s.id] ?? s.default}</span>
				</div>
			{:else if s.type === 'password'}
				<div class="pw">
					<input
						{id}
						class="input"
						type={reveal[s.id] ? 'text' : 'password'}
						autocomplete="new-password"
						spellcheck="false"
						placeholder={tr(s.placeholder ?? '')}
						value={String(values[s.id] ?? '')}
						oninput={(e) => set(s.id, e.currentTarget.value)}
					/>
					<button
						type="button"
						class="reveal"
						aria-label={reveal[s.id] ? tr('Hide password') : tr('Show password')}
						onclick={() => (reveal = { ...reveal, [s.id]: !reveal[s.id] })}
					>
						<Icon name={reveal[s.id] ? 'eye-off' : 'eye'} size={16} />
					</button>
				</div>
			{:else if s.type === 'text' && s.multiline}
				<textarea
					dir="auto"
					{id}
					class="input"
					rows="4"
					placeholder={tr(s.placeholder ?? '')}
					value={String(values[s.id] ?? '')}
					oninput={(e) => set(s.id, e.currentTarget.value)}></textarea>
			{:else}
				<input
					{id}
					class="input"
					type="text"
					autocomplete={live ? 'off' : undefined}
					spellcheck={live ? false : undefined}
					placeholder={tr(s.placeholder ?? '')}
					value={String(values[s.id] ?? '')}
					oninput={(e) => set(s.id, e.currentTarget.value)}
				/>
			{/if}
		{/if}
		{#if s.help}<p class="help">{tr(s.help)}</p>{/if}
	</div>
{/snippet}

<div class="form" class:compact>
	{#if quick}
		<div class="field">
			<span class="label" id="{idPrefix}-quick">{tr(quick.label)}</span>
			<div class="quick" role="radiogroup" aria-labelledby="{idPrefix}-quick">
				{#each quick.choices as { label, params } (label)}
					<button
						type="button"
						role="radio"
						aria-checked={chosen(params)}
						dir="auto"
						onclick={() => (values = { ...values, ...params })}
					>
						{tr(label)}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	{#each basic as s (s.id)}{@render field(s)}{/each}
	{#if advanced.length}
		<button type="button" class="more" aria-expanded={more} onclick={() => (more = !more)}>
			<Icon name={more ? 'chevron-down' : 'chevron-right'} size={16} />
			{more ? tr('Fewer options') : tr('More options ({count})', { count: advanced.length })}
		</button>
		{#if more}
			<div class="advanced">
				{#each advanced as s (s.id)}{@render field(s)}{/each}
			</div>
		{/if}
	{/if}
</div>

<style>
	.form {
		display: grid;
		gap: var(--s-4);
	}
	.compact {
		gap: var(--s-3);
	}
	.field {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 6px;
	}
	label,
	.label {
		font-size: var(--fs-14);
		font-weight: 550;
		display: flex;
		align-items: baseline;
		gap: 6px;
	}
	.unit {
		color: var(--muted);
		font-size: var(--fs-12);
		font-weight: 400;
	}
	.help {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.quick {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(56px, 1fr));
		gap: 6px;
	}
	.quick button {
		min-height: 40px;
		padding: 4px;
		border: 1px solid var(--line-strong);
		border-radius: 10px;
		background: var(--surface);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 600;
		line-height: 1.2;
		cursor: pointer;
	}
	.quick button:hover {
		background: var(--tile);
	}
	.quick [aria-checked='true'] {
		border-color: var(--accent);
		background: var(--primary-soft);
		box-shadow: 0 0 0 1px var(--accent);
	}
	@media (forced-colors: active) {
		.quick [aria-checked='true'] {
			outline: 2px solid CanvasText;
		}
	}
	.segmented {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px;
		background: var(--tile);
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.segmented button {
		flex: 1 1 auto;
		min-height: 36px;
		max-inline-size: 100%;
		padding: 0 12px;
		border-radius: 9px;
		border: 0;
		background: transparent;
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
		transition:
			background var(--t-micro) var(--ease),
			color var(--t-micro) var(--ease);
	}
	.segmented button:hover {
		color: var(--text);
	}
	.segmented button.on {
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-1);
		outline: 1px solid var(--line-strong);
	}
	.range {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.range input {
		flex: 1;
		min-inline-size: 0;
		accent-color: var(--accent);
		height: 28px;
	}
	.range output {
		min-width: 4ch;
		text-align: end;
		font-size: var(--fs-14);
	}
	.color {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.color input {
		width: 44px;
		height: 36px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: none;
		padding: 2px;
	}
	.pw {
		position: relative;
	}
	.pw .input {
		padding-inline-end: 44px;
	}
	.reveal {
		position: absolute;
		inset-inline-end: 4px;
		top: 50%;
		transform: translateY(-50%);
		width: 36px;
		height: 36px;
		display: grid;
		place-items: center;
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
		border-radius: 8px;
	}
	.switch {
		display: flex;
		align-items: center;
		gap: 10px;
		cursor: pointer;
		font-weight: 500;
		min-height: 32px;
	}
	.switch input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}
	.track {
		position: relative;
		direction: ltr;
		width: 38px;
		height: 22px;
		flex: none;
		border-radius: 999px;
		background: var(--tile-hover);
		border: 1px solid var(--line-strong);
		transition: background var(--t-state) var(--ease);
	}
	.knob {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--muted);
		transition:
			transform var(--t-state) var(--ease-spring),
			background var(--t-state) var(--ease);
	}
	.switch input:checked + .track {
		background: var(--primary-soft);
		border-color: var(--accent);
	}
	.switch input:checked + .track .knob {
		transform: translateX(16px);
		background: var(--accent);
	}
	.switch input:focus-visible + .track {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.more {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		justify-self: start;
		min-height: 36px;
		padding: 0 6px;
		border: 0;
		background: none;
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
	}
	.more:hover {
		color: var(--text);
	}
	.advanced {
		display: grid;
		gap: var(--s-4);
		padding-inline-start: var(--s-3);
		border-inline-start: 2px solid var(--line);
	}
	/* Fingers get 44 px targets. */
	@media (pointer: coarse) {
		.quick button,
		.segmented button,
		.more,
		.color input {
			min-height: 44px;
		}
		.reveal {
			width: 44px;
			height: 44px;
		}
	}
</style>
