<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { mimeFromName, uiLabel } from '@tiffin/core';

	const titles = {
		http: uiLabel('HTTP status codes'),
		mime: uiLabel('Common MIME labels'),
		ascii: 'ASCII values',
		git: uiLabel('Version control terms')
	};
	let { topic }: { topic: keyof typeof titles } = $props();
	let open = $state(false);

	function entries(): [string, string][] {
		switch (topic) {
			case 'mime':
				return 'txt html css js json xml csv yaml pdf zip png jpg svg webp mp3 mp4'
					.split(' ')
					.map((ext) => [`.${ext}`, mimeFromName(`file.${ext}`)]);
			case 'ascii': {
				const controls =
					'NUL SOH STX ETX EOT ENQ ACK BEL BS TAB LF VT FF CR SO SI DLE DC1 DC2 DC3 DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US Space'.split(
						' '
					);
				return Array.from({ length: 128 }, (_, n) => [
					`${n} / 0x${n.toString(16).padStart(2, '0').toUpperCase()}`,
					controls[n] ?? (n === 127 ? 'DEL' : String.fromCharCode(n))
				]);
			}
			case 'git':
				return [
					[uiLabel('Repository'), uiLabel('A project and its recorded history.')],
					[uiLabel('Working tree'), uiLabel('The files you can edit now.')],
					[uiLabel('Stage'), uiLabel('Select changes to include in the next commit.')],
					[uiLabel('Commit'), uiLabel('A recorded snapshot with a description.')],
					[uiLabel('Branch'), uiLabel('A movable label for a line of work.')],
					[uiLabel('Diff'), uiLabel('The changes between two versions.')],
					[uiLabel('Patch'), uiLabel('A text representation of a set of changes.')],
					[uiLabel('Merge'), uiLabel('Combine lines of work.')],
					[uiLabel('Tag'), uiLabel('A name for a specific revision, often a release.')]
				];
			case 'http':
				return [
					['100', uiLabel('Continue')],
					['200', 'OK'],
					['201', uiLabel('Created')],
					['202', uiLabel('Accepted')],
					['204', uiLabel('No content')],
					['206', uiLabel('Partial content')],
					['301', uiLabel('Moved permanently')],
					['302', uiLabel('Found')],
					['304', uiLabel('Not modified')],
					['307', uiLabel('Temporary redirect')],
					['308', uiLabel('Permanent redirect')],
					['400', uiLabel('Bad request')],
					['403', uiLabel('Forbidden')],
					['404', uiLabel('Not found')],
					['409', uiLabel('Conflict')],
					['413', uiLabel('Content too large')],
					['415', uiLabel('Unsupported media type')],
					['422', uiLabel('Unprocessable content')],
					['429', uiLabel('Too many requests')],
					['500', uiLabel('Internal server error')],
					['502', uiLabel('Bad gateway')],
					['503', uiLabel('Service unavailable')],
					['504', uiLabel('Gateway timeout')]
				];
		}
	}
</script>

<details bind:open>
	<summary>{tr('{value} · offline reference', { value: tr(titles[topic]) })}</summary>
	{#if open}
		<dl>
			{#each entries() as [term, meaning] (term)}
				<dt>{topic === 'git' ? tr(term) : term}</dt>
				<dd>{tr(meaning)}</dd>
			{/each}
		</dl>
	{/if}
</details>

<style>
	details {
		min-width: 0;
		font-size: var(--fs-14);
	}
	summary {
		cursor: pointer;
		font-weight: 600;
		padding-block: var(--s-3);
	}
	dl {
		margin: 0;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-2) var(--s-3);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	dt {
		font-family: var(--font-mono);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
