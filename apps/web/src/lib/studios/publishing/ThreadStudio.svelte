<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError, messageDetail, type UiMessage } from '@tiffin/core';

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
	let error = $state<UiMessage>('');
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
				e instanceof ToolError
					? messageDetail(e)
					: 'Could not split this text. Try a shorter draft.';
		}
	}
	function edit(index: number, content: string) {
		posts[index] = content;
		text = posts.join('');
	}
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Prepare a thread')}>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				value={text}
				onvalue={reset}
				label={tr('Thread text')}
				maxBytes={threadBytes}
			/>
			<div class="fields">
				<label>
					{tr('Character limit per post')}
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
					{tr('Includes numbering like')} <code>1/3 </code>
					{tr(
						'and the space after it. Each visible character, including a joined emoji, counts once.'
					)}
				</p>
				<p class="hint">
					{tr(
						'HTTP, HTTPS and www. links stay together through the next space. Platforms can count differently. Nothing is posted or saved.'
					)}
				</p>
				<Button variant="primary" onclick={split} disabled={!text || tooLong}>
					{tr('Split thread')}
				</Button>
				{#if tooLong}<p role="alert">{tr('Use up to 64 KB of UTF-8 text.')}</p>{/if}
				{#if error}<p role="alert">{tr(error)}</p>{/if}
			</div>
		</div>
		<p role="status">
			{#if posts.length}{tr('{count} numbered {value} · {value2}', {
					count: posts.length,
					value: posts.length === 1 ? tr('post') : tr('posts'),
					value2: valid ? tr('All within limit') : tr('Review posts before copying')
				})}{/if}
		</p>
	</section>
	{#if posts.length}
		<section class="card panel" aria-label={tr('Numbered posts')}>
			<div class="row between">
				<h2>{tr('Edit & copy')}</h2>
				<CopyButton label={tr('Copy all')} text={valid ? numbered.join('\n\n') : ''} />
			</div>
			<p class="hint">
				{tr(
					'Edits also update the source. Split again to rebalance the posts. Copy includes the number and a space.'
				)}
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
							label={tr('Copy post')}
							ariaLabel={tr('Copy post {index}', { index: i + 1 })}
							text={copyable[i] ? numbered[i]! : ''}
						/>
					</div>
					<textarea
						dir="auto"
						class="input"
						rows="4"
						autocomplete="off"
						spellcheck="false"
						aria-label={tr('Post {index} text', { index: i + 1 })}
						value={body}
						oninput={(e) => edit(i, e.currentTarget.value)}></textarea>
					{#if !body.trim()}
						<p role="alert">
							{tr(
								'Post {index} is blank or only whitespace. Add text or raise the limit and split again.',
								{ index: i + 1 }
							)}
						</p>
					{:else if used !== undefined && used > limit}
						<p role="alert">
							{tr('Post {index} is {value} over the limit. Shorten it or split again.', {
								index: i + 1,
								value: used - limit
							})}
						</p>
					{/if}
				</div>
			{/each}
		</section>
	{/if}
</Workspace>
