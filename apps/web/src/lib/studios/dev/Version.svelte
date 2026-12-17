<script lang="ts">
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
		<section class="card panel" aria-label="Version inputs">
			<div class="row between">
				<h2>Compare versions</h2>
				<Button size="sm" variant="ghost" onclick={() => (candidate = other = range = '')}>
					Clear
				</Button>
			</div>
			<label>
				Candidate version
				<input
					class="input mono"
					bind:value={candidate}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="1.0.0-rc.2+build.7"
					aria-invalid={!!candidate && !parsed.ok}
				/>
			</label>
			{#if !parsed.ok && candidate}<p role="alert">{parsed.error}</p>{/if}
			<label>
				Compare with
				<input
					class="input mono"
					bind:value={other}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="1.0.0"
					aria-invalid={!!other && !comparison.ok}
				/>
			</label>
			{#if other && !comparison.ok}<p role="alert">{comparison.error}</p>{/if}
			<label>
				Dependency range
				<input
					class="input mono"
					bind:value={range}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder=">=1.0.0 <2.0.0"
					aria-invalid={!!range && compatible?.ok === false}
				/>
			</label>
			{#if range && compatible && !compatible.ok}<p role="alert">{compatible.error}</p>{/if}
			<p class="hint">
				Use an exact version, comparison, <code>^1.2.3</code>, <code>~1.2</code>, <code>1.x</code>,
				<code>*</code> or <code>1.2 - 2.0</code>. Spaces mean AND; <code>||</code> means OR. No package
				registry is consulted.
			</p>
		</section>
		<section class="card panel" aria-label="Version results">
			<h2>Precedence &amp; compatibility</h2>
			{#if parsed.ok}
				{@const v = parsed.value}
				<div class="tile" role="status">
					{#if comparison.ok}
						{@const order = compareVersions(v, comparison.value)}
						<p>
							Candidate has <strong>
								{order > 0 ? 'higher' : order < 0 ? 'lower' : 'equal'} precedence
							</strong>.
						</p>
					{/if}
					{#if range && compatible?.ok}
						<p>
							Candidate <strong>
								{compatible.value ? 'satisfies' : 'does not satisfy'} this range
							</strong>.
						</p>
					{/if}
				</div>
				<dl>
					<dt>Major / minor / patch</dt>
					<dd>{v.major.toString()} / {v.minor.toString()} / {v.patch.toString()}</dd>
					<dt>Prerelease</dt>
					<dd>{v.prerelease.join('.') || 'None'}</dd>
					<dt>Build</dt>
					<dd>{v.build || 'None'}</dd>
				</dl>
				<p class="hint">
					Build labels do not affect precedence. A prerelease only qualifies if the same alternative
					explicitly includes a prerelease comparator for its major.minor.patch.
				</p>
			{:else}
				<p class="hint">Enter a candidate like 1.0.0 or 1.0.0-rc.2+build.7.</p>
			{/if}
		</section>
	</div>
	{#if parsed.ok}
		<section class="card panel" aria-label="Increments">
			<h2>Next versions</h2>
			<p class="hint">
				A release increment can promote a matching prerelease. Build labels are dropped.
			</p>
			<div class="pair">
				{#each Object.entries(increments(parsed.value)) as [label, text] (label)}
					<Result {label} {text} />
				{/each}
			</div>
		</section>
	{/if}
</Workspace>

<style>
	dl {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-2);
		margin: 0;
	}
	dd {
		margin: 0;
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
</style>
