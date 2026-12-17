<script lang="ts">
	import Button from '#lib/ui/Button.svelte';

	let field: HTMLInputElement;
	let answer = $state('');
	let result = $state<'correct' | 'retry'>();

	function check() {
		result = answer.trim().toUpperCase() === 'ECHO' ? 'correct' : 'retry';
	}

	function retry() {
		answer = '';
		result = undefined;
		field.focus();
	}
</script>

<section class="card panel" aria-label="Sound puzzle">
	<h2>What’s the flag?</h2>
	<p class="hint">
		Each bright band comes from tones in this original practice recording. Enter just the word. Your
		guess is checked here and isn’t saved.
	</p>
	<details>
		<summary>Hint</summary>
		<p>Use Full clip. Read across the bright shapes from left to right, between 1 and 5 kHz.</p>
	</details>
	<details>
		<summary>Alternative clue without the graph or sound</summary>
		<p>
			You call out in a canyon. What comes back? For another clue, take the first letters of Elm,
			Cedar, Hazel and Oak.
		</p>
	</details>
	<div class="row">
		<label>
			Puzzle flag
			<input
				class="input"
				bind:this={field}
				bind:value={answer}
				maxlength="32"
				autocomplete="off"
				spellcheck="false"
				autocorrect="off"
				oninput={() => (result = undefined)}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.isComposing) check();
				}}
			/>
		</label>
		<Button variant="primary" onclick={check} disabled={!answer.trim()}>Check flag</Button>
		{#if result}<Button onclick={retry}>Try again</Button>{/if}
	</div>
	<p role="status">
		{#if result === 'correct'}
			Correct! The bright strokes are groups of tones switching on and off over time.
		{:else if result === 'retry'}
			Not quite. Try the hint or the alternative clue.
		{/if}
	</p>
</section>

<style>
	summary {
		cursor: pointer;
		padding-block: var(--s-2);
	}
	.row {
		align-items: end;
	}
</style>
