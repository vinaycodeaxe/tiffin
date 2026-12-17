<script lang="ts">
	import { ToolError } from '@tiffin/core';
	import { graphemeCount } from '@tiffin/tools/lib/text';
	import { postPrefix, splitThread, threadBytes } from '@tiffin/tools/lib/thread';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import TextSource from './TextSource.svelte';
	import type { Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	let text = $state('');
	let limit = $state(280);
	let posts = $state<string[]>([]);
	let error = $state('');
	const tooLong = $derived(
		text.length > threadBytes || new TextEncoder().encode(text).length > threadBytes
	);
	const numbered = $derived(posts.map((body, i) => postPrefix(i + 1, posts.length) + body));
	const counts = $derived(tooLong ? [] : numbered.map(graphemeCount));
	const copyable = $derived(
		posts.map((body, i) => !tooLong && !!body.trim() && counts[i]! <= limit)
	);
	const valid = $derived(copyable.every(Boolean));

	function reset(content: string) {
		text = content;
		posts = [];
		error = '';
	}
	function split() {
		reset(text);
		try {
			posts = splitThread(text, limit);
		} catch (e) {
			error =
				e instanceof ToolError ? e.message : 'Could not split this text. Try a shorter draft.';
		}
	}
	function edit(index: number, content: string) {
		posts[index] = content;
		text = posts.join('');
	}
</script>

<Workspace>
	<section class="card panel" aria-label="Prepare a thread">
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				value={text}
				onvalue={reset}
				label="Thread text"
				maxBytes={threadBytes}
			/>
			<div class="fields">
				<label>
					Character limit per post
					<input
						class="input"
						type="number"
						min="5"
						max="10000"
						value={Number.isNaN(limit) ? '' : limit}
						oninput={(e) => {
							limit = e.currentTarget.valueAsNumber;
							reset(text);
						}}
					/>
				</label>
				<p>
					Includes numbering like <code>1/3 </code> and the space after it. Each visible character, including
					a joined emoji, counts once.
				</p>
				<p class="hint">
					HTTP, HTTPS and www. links stay together through the next space. Platforms can count
					differently. Nothing is posted or saved.
				</p>
				<Button variant="primary" onclick={split} disabled={!text || tooLong}>Split thread</Button>
				{#if tooLong}<p role="alert">Use up to 64 KB of UTF-8 text.</p>{/if}
				{#if error}<p role="alert">{error}</p>{/if}
			</div>
		</div>
		<p role="status">
			{#if posts.length}{posts.length} numbered {posts.length === 1 ? 'post' : 'posts'} · {valid
					? 'All within limit'
					: 'Review posts before copying'}{/if}
		</p>
	</section>
	{#if posts.length}
		<section class="card panel" aria-label="Numbered posts">
			<div class="row between">
				<h2>Edit & copy</h2>
				<CopyButton label="Copy all" text={valid ? numbered.join('\n\n') : ''} />
			</div>
			<p class="hint">
				Edits also update the source. Split again to rebalance the posts. Copy includes the number
				and a space.
			</p>
			{#each posts as body, i (i)}
				{@const used = counts[i]}
				<div class="tile fields">
					<div class="row between">
						<strong class="mono">{postPrefix(i + 1, posts.length)}</strong>
						{#if used !== undefined}
							<span class="mono hint">{used} / {limit}</span>
						{/if}
						<CopyButton
							label="Copy post"
							ariaLabel="Copy post {i + 1}"
							text={copyable[i] ? numbered[i]! : ''}
						/>
					</div>
					<textarea
						class="input"
						rows="4"
						autocomplete="off"
						spellcheck="false"
						aria-label="Post {i + 1} text"
						value={body}
						oninput={(e) => edit(i, e.currentTarget.value)}></textarea>
					{#if !body.trim()}
						<p role="alert">
							Post {i + 1} is blank or only whitespace. Add text or raise the limit and split again.
						</p>
					{:else if used !== undefined && used > limit}
						<p role="alert">
							Post {i + 1} is {used - limit} over the limit. Shorten it or split again.
						</p>
					{/if}
				</div>
			{/each}
		</section>
	{/if}
</Workspace>
