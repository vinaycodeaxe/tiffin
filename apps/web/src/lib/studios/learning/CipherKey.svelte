<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import Button from '#lib/ui/Button.svelte';

	/**
	 * The key of a simple substitution, letter by letter. `alphabet` is what stands for A, B, C and so on, with a dot for a
	 * letter that's still open. Somebody who reads a text thinks the other way round: what does this letter mean?
	 */
	interface Props {
		alphabet: string;
		way: 'decode' | 'encode';
		/** The letters in the text, when it's about reading. The others don't matter. */
		used?: string;
	}
	let { alphabet = $bindable(), way, used }: Props = $props();
	const AZ = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
	const signs = $derived([...alphabet.toUpperCase().padEnd(26, '.')]);
	const shown = $derived(
		way === 'encode' || !used ? AZ : AZ.filter((letter) => used.includes(letter))
	);
	const meaning = (letter: string) => {
		const at = way === 'encode' ? signs[AZ.indexOf(letter)]! : (AZ[signs.indexOf(letter)] ?? '');
		return at === '.' ? '' : at;
	};
	let boxes = $state<HTMLElement>();

	/** Two letters never mean the same, so the one that had it before gets the other's. */
	async function set(letter: string, typed: string, place: number) {
		// The cursor can be before or after the old letter. Only the new one counts.
		const only = typed.toUpperCase().replace(/[^A-Z]/g, '');
		const next = (only.replace(meaning(letter), '') || only).at(-1) ?? '';
		const list = [...signs];
		if (way === 'encode') {
			if (!next) return;
			const before = list.indexOf(next);
			const at = AZ.indexOf(letter);
			if (before >= 0) list[before] = list[at]!;
			list[at] = next;
		} else {
			const before = list.indexOf(letter);
			if (next) {
				const at = AZ.indexOf(next);
				const other = list[at]!;
				list[at] = letter;
				if (before >= 0 && before !== at) list[before] = other;
			} else if (before >= 0) list[before] = '.';
		}
		alphabet = list.join('');
		if (!next) return;
		await tick();
		boxes?.querySelectorAll('input')[place + 1]?.focus();
	}

	function shuffle() {
		const list = [...AZ];
		const random = crypto.getRandomValues(new Uint32Array(26));
		for (let i = 25; i; i--) {
			const j = random[i]! % (i + 1);
			[list[i], list[j]] = [list[j]!, list[i]!];
		}
		alphabet = list.join('');
	}
</script>

<p class="hint">
	{way === 'encode'
		? tr('Above: your letter. Below: what stands for it.')
		: tr('Above: the letter in the text. Below: what it means.')}
</p>
<div class="boxes" role="group" aria-label={tr('Cipher key')} dir="ltr" bind:this={boxes}>
	{#each shown as letter, place (letter)}
		<label>
			<span>{letter}</span>
			<input
				autocomplete="off"
				autocapitalize="characters"
				autocorrect="off"
				spellcheck="false"
				maxlength="2"
				onfocus={(e) => e.currentTarget.select()}
				bind:value={() => meaning(letter), (value: string) => void set(letter, value, place)}
			/>
		</label>
	{/each}
</div>
{#if way === 'encode'}
	<div><Button size="sm" icon="shuffle" onclick={shuffle}>{tr('Shuffle')}</Button></div>
{/if}

<style>
	.boxes {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
		gap: var(--s-2) 6px;
	}
	label {
		display: grid;
		justify-items: center;
		gap: 2px;
		font: 600 var(--fs-14) var(--font-mono);
	}
	span {
		color: var(--muted);
	}
	input {
		width: 100%;
		min-height: 38px;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		color: var(--text);
		font: 600 var(--fs-16) var(--font-mono);
		text-align: center;
		text-transform: uppercase;
	}
	input:focus {
		outline: none;
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	@media (pointer: coarse) {
		.boxes {
			grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
		}
		input {
			min-height: 44px;
		}
	}
</style>
