<script lang="ts">
	import { repetitions, writingBytes } from '@tiffin/tools/lib/writing';
	import { evaluate } from '#lib/studios/data/desk.js';
	import Button from '#lib/ui/Button.svelte';
	import type { Intake } from './stills.svelte.js';
	import TextSource from './TextSource.svelte';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let text = $state('');
	let size = $state(1);
	let minimum = $state(3);
	let matchCase = $state(false);
	let results = $state.raw<ReturnType<typeof repetitions> | null>(null);
	let error = $state('');
	let start = $state(0);
	const pageSize = 8;

	function clear() {
		error = '';
		results = null;
		start = 0;
	}

	function find() {
		clear();
		const checked = evaluate(() => repetitions(text, size, minimum, matchCase));
		results = checked.result;
		error = checked.error;
	}
</script>

<Workspace>
	<section class="card panel" aria-label="Review writing">
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label="Writing to review"
				value={text}
				maxBytes={writingBytes}
				limitInput
				onvalue={(value: string) => {
					clear();
					text = value;
				}}
			/>
			<div class="fields">
				<label>
					Look for
					<select class="input" bind:value={size} onchange={clear}>
						<option value={1}>Single words</option>
						{#each [2, 3, 4, 5, 6] as n (n)}
							<option value={n}>{n}-word phrases</option>
						{/each}
					</select>
				</label>
				<label>
					Minimum length in characters
					<input
						type="number"
						class="input"
						inputmode="numeric"
						min="1"
						max="100"
						bind:value={minimum}
						oninput={clear}
					/>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={matchCase} onchange={clear} />Match case
				</label>
				<p class="hint">
					Length excludes spaces. Matches may overlap. Punctuation between words and line breaks end
					a phrase.
				</p>
				<Button variant="primary" disabled={!text.trim()} onclick={find}>Find repetitions</Button>
				{#if error}<p role="alert">{error}</p>{/if}
			</div>
		</div>
	</section>
	{#if results}
		<section class="card panel" aria-label="Repeated passages">
			<h2 aria-live="polite">
				{results.length
					? `Repeated ${size === 1 ? 'words' : 'phrases'}: ${results.length}`
					: 'No repetitions found'}
			</h2>
			{#if results.length}
				<p class="hint">
					Most frequent first. Up to three examples of each, in their original spelling.
				</p>
				{#if results.length > pageSize}
					<div class="row">
						<Button size="sm" disabled={!start} onclick={() => (start -= pageSize)}>
							Previous
						</Button>
						<span role="status">
							{start + 1}–{Math.min(start + pageSize, results.length)} of {results.length}
						</span>
						<Button
							size="sm"
							disabled={start + pageSize >= results.length}
							onclick={() => (start += pageSize)}
						>
							Next
						</Button>
					</div>
				{/if}
				{#each results.slice(start, start + pageSize) as result (result)}
					<div class="tile fields">
						<h3><bdi>{result.phrase}</bdi> · {result.count} matches</h3>
						{#each result.examples as excerpt, i (i)}
							<p dir="auto">{excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}</p>
						{/each}
					</div>
				{/each}
			{/if}
		</section>
	{/if}
</Workspace>

<style>
	.tile {
		overflow-wrap: anywhere;
	}
	.tile p {
		white-space: pre-wrap;
	}
	mark {
		color: var(--on-primary);
		background: var(--primary);
	}
</style>
