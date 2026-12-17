<script lang="ts">
	import { changeTypes, describeChange } from '@tiffin/tools/lib/changes';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';
	import Result from './Result.svelte';
	import Reference from './Reference.svelte';

	let type = $state<(typeof changeTypes)[number]>('feat');
	let scope = $state('');
	let words = $state('');
	let breaking = $state(false);
	const result = $derived(preview(() => describeChange(type, scope, words, breaking)));
</script>

<Workspace>
	<div class="pair">
		<section class="card panel" aria-label="Change details">
			<h2>Describe one change</h2>
			<div class="pair">
				<label>
					Type
					<select class="input" bind:value={type}>
						{#each changeTypes as choice (choice)}<option>{choice}</option>{/each}
					</select>
				</label>
				<label>
					Scope (optional)
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						bind:value={scope}
						placeholder="menu"
					/>
				</label>
			</div>
			<label>
				Description
				<input
					class="input"
					autocomplete="off"
					spellcheck="false"
					bind:value={words}
					placeholder="show seasonal items"
				/>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={breaking} /> Breaking change (!)
			</label>
			<div class="row">
				<Button
					size="sm"
					onclick={() => {
						type = 'feat';
						scope = 'menu';
						words = 'show seasonal items';
						breaking = false;
					}}
				>
					Use example
				</Button>
				<Button
					size="sm"
					variant="ghost"
					onclick={() => {
						type = 'feat';
						scope = words = '';
						breaking = false;
					}}
				>
					Clear
				</Button>
			</div>
		</section>
		<section class="card panel" aria-label="Change preview">
			<h2>Suggested wording</h2>
			{#if result.ok}
				<Result label="Commit subject" text={result.value.subject} />
				<Result label="Branch label" text={result.value.branch} />
			{:else if words || scope}
				<p role="alert">{result.error}</p>
			{:else}
				<p class="hint">Use a short verb phrase like “show seasonal items”.</p>
			{/if}
			<p class="hint">
				Only your words are used. This does not read a repository or create a branch or commit.
			</p>
			<Reference topic="git" />
		</section>
	</div>
</Workspace>
