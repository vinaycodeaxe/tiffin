<script lang="ts">
	import { mimeFromName } from '@tiffin/core';

	const titles = {
		http: 'HTTP status codes',
		mime: 'Common MIME labels',
		ascii: 'ASCII values',
		git: 'Version control terms'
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
					['Repository', 'A project and its recorded history.'],
					['Working tree', 'The files you can edit now.'],
					['Stage', 'Select changes to include in the next commit.'],
					['Commit', 'A recorded snapshot with a description.'],
					['Branch', 'A movable label for a line of work.'],
					['Diff', 'The changes between two versions.'],
					['Patch', 'A text representation of a set of changes.'],
					['Merge', 'Combine lines of work.'],
					['Tag', 'A name for a specific revision, often a release.']
				];
			case 'http':
				return [
					['100', 'Continue'],
					['200', 'OK'],
					['201', 'Created'],
					['202', 'Accepted'],
					['204', 'No content'],
					['206', 'Partial content'],
					['301', 'Moved permanently'],
					['302', 'Found'],
					['304', 'Not modified'],
					['307', 'Temporary redirect'],
					['308', 'Permanent redirect'],
					['400', 'Bad request'],
					['403', 'Forbidden'],
					['404', 'Not found'],
					['409', 'Conflict'],
					['413', 'Content too large'],
					['415', 'Unsupported media type'],
					['422', 'Unprocessable content'],
					['429', 'Too many requests'],
					['500', 'Internal server error'],
					['502', 'Bad gateway'],
					['503', 'Service unavailable'],
					['504', 'Gateway timeout']
				];
		}
	}
</script>

<details bind:open>
	<summary>{titles[topic]} · offline reference</summary>
	{#if open}
		<dl>
			{#each entries() as [term, meaning] (term)}
				<dt>{term}</dt>
				<dd>{meaning}</dd>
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
