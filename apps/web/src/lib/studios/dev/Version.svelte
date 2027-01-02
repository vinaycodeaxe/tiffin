<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { compareVersions, increments, parseVersion, satisfies } from '@tiffin/tools/lib/semver';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';
	import Result from './Result.svelte';

	let candidate = $state('1.10.0');
	let other = $state('1.9.0');
	let range = $state('^1.9.0');
	const parsed = $derived(preview(() => parseVersion(candidate)));
	const comparison = $derived(preview(() => parseVersion(other)));
	const compatible = $derived(parsed.ok ? preview(() => satisfies(parsed.value, range)) : null);
</script>

<Workspace>
	<div class="pair">
		<section class="card panel" aria-label={tr('Version inputs')}>
			<div class="row between">
				<h2>{tr('Compare versions')}</h2>
				<Button size="sm" variant="ghost" onclick={() => (candidate = other = range = '')}>
					{tr('Clear')}
				</Button>
			</div>
			<label>
				{tr('Candidate version')}
				<input
					dir="ltr"
					class="input mono"
					bind:value={candidate}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={tr('1.0.0-rc.2+build.7')}
					aria-invalid={!!candidate && !parsed.ok}
				/>
			</label>
			{#if !parsed.ok && candidate}<p role="alert">{tr(parsed.error)}</p>{/if}
			<label>
				{tr('Compare with')}
				<input
					dir="ltr"
					class="input mono"
					bind:value={other}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="1.0.0"
					aria-invalid={!!other && !comparison.ok}
				/>
			</label>
			{#if other && !comparison.ok}<p role="alert">{tr(comparison.error)}</p>{/if}
			<label>
				{tr('Dependency range')}
				<input
					dir="ltr"
					class="input mono"
					bind:value={range}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder=">=1.0.0 <2.0.0"
					aria-invalid={!!range && compatible?.ok === false}
				/>
			</label>
			{#if range && compatible && !compatible.ok}<p role="alert">{tr(compatible.error)}</p>{/if}
			<p class="hint">
				{tr('Use an exact version, comparison,')} <code>^1.2.3</code>, <code>~1.2</code>,
				<code>1.x</code>,
				<code>*</code>
				{tr('or')} <code>1.2 - 2.0</code>{tr('. Spaces mean AND;')} <code>||</code>
				{tr('means OR. No package registry is consulted.')}
			</p>
		</section>
		<section class="card panel" aria-label={tr('Version results')}>
			<h2>{tr('Precedence & compatibility')}</h2>
			{#if parsed.ok}
				{@const v = parsed.value}
				<div class="tile" role="status">
					{#if comparison.ok}
						{@const order = compareVersions(v, comparison.value)}
						<p>
							{tr('Candidate has')}
							<strong>
								{tr('{value} precedence', {
									value: order > 0 ? tr('higher') : order < 0 ? tr('lower') : tr('equal')
								})}
							</strong>.
						</p>
					{/if}
					{#if range && compatible?.ok}
						<p>
							{tr('Candidate')}
							<strong>
								{tr('{value} this range', {
									value: compatible.value ? tr('satisfies') : tr('does not satisfy')
								})}
							</strong>.
						</p>
					{/if}
				</div>
				<dl>
					<dt>{tr('Major / minor / patch')}</dt>
					<dd>{v.major.toString()} / {v.minor.toString()} / {v.patch.toString()}</dd>
					<dt>{tr('Prerelease')}</dt>
					<dd>{v.prerelease.join('.') || tr('Not set')}</dd>
					<dt>{tr('Build')}</dt>
					<dd>{v.build || tr('Not set')}</dd>
				</dl>
				<p class="hint">
					{tr(
						'Build labels do not affect precedence. A prerelease only qualifies if the same alternative explicitly includes a prerelease comparator for its major.minor.patch.'
					)}
				</p>
			{:else}
				<p class="hint">{tr('Enter a candidate like 1.0.0 or 1.0.0-rc.2+build.7.')}</p>
			{/if}
		</section>
	</div>
	{#if parsed.ok}
		<section class="card panel" aria-label={tr('Increments')}>
			<h2>{tr('Next versions')}</h2>
			<p class="hint">
				{tr('A release increment can promote a matching prerelease. Build labels are dropped.')}
			</p>
			<div class="pair">
				{#each Object.entries(increments(parsed.value)) as [label, text] (label)}
					<Result label={tr(label)} {text} />
				{/each}
			</div>
		</section>
	{/if}
</Workspace>

<style>
	dl {
		display: grid;
		grid-template-columns: fit-content(55%) minmax(0, 1fr);
		gap: var(--s-2);
		margin: 0;
	}
	dd {
		margin: 0;
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	@media (width < 480px) {
		dl {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
		dd {
			margin-block-end: var(--s-2);
		}
	}
</style>
