<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';

	import { locateJsonError } from '@tiffin/tools/lib/json-locate';
	import { inferModel, LANGUAGES, printModel, type Language } from '@tiffin/tools/lib/json-types';
	import { download } from '#lib/files.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	const SAMPLE = `[
  {
    "id": 1042,
    "customer": { "name": "Priya Kulkarni", "email": "priya@example.com" },
    "items": [
      { "sku": "LASSI-500", "qty": 2, "price": 45.5 },
      { "sku": "THALI", "qty": 1, "price": 180, "notes": "less spicy" }
    ],
    "paid": true,
    "createdAt": "2025-03-14T09:30:00Z",
    "coupon": null
  },
  {
    "id": 1043,
    "customer": { "name": "Arjun Rao", "email": "arjun@example.com" },
    "items": [],
    "paid": false,
    "createdAt": "2025-03-14T10:05:00Z",
    "coupon": "WELCOME10"
  }
]`;

	let input = $state(SAMPLE);
	let source = $state(SAMPLE);
	let rootName = $state('Order');
	let lang = $state<Language>('typescript');
	let style = $state<'interface' | 'type'>('interface');

	onMount(() => {
		const json = files.find((f) => f.type === 'application/json');
		if (json) {
			void json.blob.text().then((t) => {
				input = t;
				source = t;
				rootName =
					json.name
						.replace(/\.[^.]+$/, '')
						.replace(/[^A-Za-z0-9]+/g, ' ')
						.trim() || 'Root';
			});
		}
	});

	$effect(() => {
		const v = input;
		const t = setTimeout(() => (source = v), v.length > 50_000 ? 300 : 80);
		return () => clearTimeout(t);
	});

	const result = $derived.by(
		(): { ok: true; code: string; samples: number } | { ok: false; error: UiMessage } => {
			if (!source.trim()) return { ok: false, error: 'Paste some JSON to start.' };
			try {
				const { model, samples } = inferModel(source, rootName.trim() || 'Root');
				return { ok: true, code: printModel(model, lang, { style }), samples };
			} catch {
				const at = locateJsonError(source);
				return {
					ok: false,
					error: at
						? phrase('Invalid JSON at line {line}, column {column}: expected {expected}.', {
								line: at.line,
								column: at.column,
								expected: phrase(at.expected)
							})
						: 'Invalid JSON.'
				};
			}
		}
	);
	const ext = $derived(LANGUAGES.find((l) => l.id === lang)!.ext);

	function save() {
		if (!result.ok) return;
		const name = `${(rootName.trim() || 'types').replace(/[^\w-]+/g, '-')}.${ext}`;
		download({ name, type: 'text/plain', blob: new Blob([result.code], { type: 'text/plain' }) });
	}
</script>

<div class="studio">
	<section class="card pane" aria-label={tr('JSON input')}>
		<div class="row">
			<label class="field grow">
				<span class="label">{tr('Root type name')}</span>
				<input
					dir="ltr"
					class="input"
					bind:value={rootName}
					spellcheck="false"
					autocomplete="off"
				/>
			</label>
			<label class="field">
				<span class="label">{tr('Language')}</span>
				<select id="types-lang" class="input" bind:value={lang}>
					{#each LANGUAGES as l (l.id)}<option value={l.id}>{tr(l.label)}</option>{/each}
				</select>
			</label>
		</div>
		{#if lang === 'typescript'}
			<Segmented
				label={tr('TypeScript style')}
				size="sm"
				bind:value={style}
				options={[
					{ value: 'interface', label: 'interface' },
					{ value: 'type', label: 'type' }
				]}
			/>
		{/if}
		<label class="field">
			<span class="label">{tr('JSON (one sample, an array, or JSON Lines)')}</span>
			<textarea
				dir="ltr"
				id="types-in"
				class="input code"
				bind:value={input}
				rows="18"
				spellcheck="false"></textarea>
		</label>
	</section>

	<section class="card pane" aria-label={tr('Generated code')}>
		<div class="row between">
			<h2 class="h">{tr(LANGUAGES.find((l) => l.id === lang)?.label)}</h2>
			<div class="actions">
				<CopyButton text={() => (result.ok ? result.code : '')} />
				<Button size="sm" icon="download" onclick={save} disabled={!result.ok}>
					{tr('Download .{ext}', { ext })}
				</Button>
			</div>
		</div>
		{#if result.ok}
			<p class="muted small" aria-live="polite">
				{tr('Inferred from {value} — keys missing from some objects become optional.', {
					value:
						result.samples > 1
							? tr('{samples} JSON Lines samples', { samples: result.samples })
							: tr('your sample')
				})}
			</p>
			<!-- Focusable so keyboard users can scroll long lines (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre
				class="out"
				role="region"
				tabindex="0"
				aria-label={tr('Generated {lang} code', { lang })}><code>{result.code}</code></pre>
		{:else}
			<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(result.error)}
			</p>
		{/if}
	</section>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	@media (min-width: 1000px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-3);
	}
	.between {
		justify-content: space-between;
		align-items: center;
	}
	.actions {
		display: flex;
		gap: 6px;
	}
	.h {
		font-size: var(--fs-16);
	}
	.field {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.grow {
		flex: 1;
		min-width: min(100%, 200px);
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.code {
		font-size: var(--fs-12);
		tab-size: 2;
	}
	.small {
		font-size: var(--fs-12);
	}
	.out {
		margin: 0;
		padding: var(--s-3);
		max-height: 620px;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-12);
		line-height: 1.55;
		tab-size: 4;
	}
	.err {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
	}
</style>
