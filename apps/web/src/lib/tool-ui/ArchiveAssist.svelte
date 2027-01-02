<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		messageDescription,
		type UiMessage,
		formatBytes,
		type Params,
		type TFile
	} from '@tiffin/core';
	import {
		encryptedZip,
		openArchive,
		prepareArchive,
		type ArchiveEntry
	} from '@tiffin/tools/lib/archive';
	import {
		buildTree,
		filesUnder,
		parseSelection,
		selectionParam,
		type TreeNode
	} from '@tiffin/tools/lib/archive-tree';
	import { SvelteSet } from 'svelte/reactivity';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		files,
		params,
		onparams
	}: { files: TFile[]; params: Params; onparams: (p: Params) => void } = $props();

	const HIDDEN = /(^|\/)(__MACOSX|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
	const file = $derived(files[0]);
	let entries = $state.raw<ArchiveEntry[]>([]);
	let single = $state<{ name: string; size: number } | null>(null);
	let encrypted = $state(false);
	let loading = $state(false);
	let error = $state<UiMessage>('');
	const open = new SvelteSet<string>();

	const visible = $derived(
		params.skipHidden === false ? entries : entries.filter((e) => !HIDDEN.test(e.path))
	);
	const tree = $derived(buildTree(visible.filter((e) => !e.path.endsWith('/'))));
	const allPaths = $derived(filesUnder(tree));
	/** Files under every folder, computed once per tree. */
	const under = $derived.by(() => {
		const map: Record<string, string[]> = {};
		const walk = (n: TreeNode): string[] => {
			const list = n.children ? n.children.flatMap(walk) : [n.path];
			if (n.children) map[n.path] = list;
			return list;
		};
		walk(tree);
		return map;
	});
	const selected = $derived.by(() => {
		const s = parseSelection(String(params.only ?? ''));
		return new Set(s && file && s.name === file.name ? s.paths : allPaths);
	});
	const selectedBytes = $derived(
		visible.reduce((n, e) => n + (selected.has(e.path) ? e.size : 0), 0)
	);

	$effect(() => {
		const f = file;
		if (!f) return;
		const controller = new AbortController();
		loading = true;
		error = '';
		entries = [];
		single = null;
		encrypted = false;
		void (async () => {
			try {
				const prepared = await prepareArchive(f.blob, f.name, f.type, 2 * 1024 ** 3);
				if (controller.signal.aborted) return;
				if (prepared.kind === 'single') {
					single = { name: prepared.name, size: prepared.data.length };
					return;
				}
				const bytes = new Uint8Array(await prepared.blob.arrayBuffer());
				// Encrypted ZIPs list fine (names aren't encrypted); zip.js extracts them.
				const zipLocked = encryptedZip(bytes);
				// The engine runs in its own worker and is closed as soon as it has listed the archive.
				const archive = await openArchive(bytes, prepared.name, controller.signal);
				archive.close();
				if (controller.signal.aborted) return;
				entries = archive.entries;
				encrypted = zipLocked;
				const top = buildTree(archive.entries.filter((x) => !x.path.endsWith('/')));
				const folders = (top.children ?? []).filter((c) => c.children).map((c) => c.path);
				open.clear();
				// Small archives open their top-level folders; big ones start collapsed.
				if (archive.entries.length <= 300) for (const p of folders) open.add(p);
			} catch (e) {
				if (controller.signal.aborted) return;
				error = messageDescription(e);
			} finally {
				if (!controller.signal.aborted) loading = false;
			}
		})();
		return () => controller.abort();
	});

	function setSelection(next: string[]) {
		if (!file) return;
		const chosen = allPaths.filter((p) => next.includes(p));
		onparams({
			...params,
			only:
				chosen.length === allPaths.length ? '' : selectionParam({ name: file.name, paths: chosen })
		});
	}

	function toggle(paths: string[], on: boolean) {
		const current = [...selected];
		setSelection(on ? [...current, ...paths] : current.filter((p) => !paths.includes(p)));
	}

	function stateOf(n: TreeNode): 'all' | 'some' | 'none' {
		const list = n.children ? (under[n.path] ?? []) : [n.path];
		const k = list.filter((p) => selected.has(p)).length;
		return k === 0 ? 'none' : k === list.length ? 'all' : 'some';
	}

	function expand(path: string) {
		if (open.has(path)) open.delete(path);
		else open.add(path);
	}

	const mixed = (on: boolean) => (el: HTMLInputElement) => {
		el.indeterminate = on;
	};
</script>

{#snippet node(n: TreeNode, depth: number)}
	{@const st = stateOf(n)}
	<li>
		<div class="row" style:padding-left="{depth * 18}px">
			{#if n.children}
				<button
					type="button"
					class="tw"
					aria-expanded={open.has(n.path)}
					aria-label="{open.has(n.path) ? tr('Collapse') : tr('Expand')} {n.name}"
					onclick={() => expand(n.path)}
				>
					<Icon name={open.has(n.path) ? 'chevron-down' : 'chevron-right'} size={16} />
				</button>
			{:else}
				<span class="tw" aria-hidden="true"></span>
			{/if}
			<label>
				<input
					type="checkbox"
					checked={st === 'all'}
					{@attach mixed(st === 'some')}
					onchange={(e) =>
						toggle(n.children ? (under[n.path] ?? []) : [n.path], e.currentTarget.checked)}
				/>
				<Icon name={n.children ? 'folder-open' : 'file'} size={16} />
				<span class="name" title={n.path}><bdi>{n.name}</bdi></span>
			</label>
			<span class="meta mono">
				{n.children
					? tr(n.files === 1 ? '{files} file ·' : '{files} files ·', { files: n.files }) + ' '
					: ''}<bdi>{formatBytes(n.size)}</bdi>
			</span>
		</div>
		{#if n.children && open.has(n.path)}
			<ul>
				{#each n.children as c (c.path)}{@render node(c, depth + 1)}{/each}
			</ul>
		{/if}
	</li>
{/snippet}

<section class="card assist" aria-label={tr('Archive contents')}>
	<header>
		<h2 class="eyebrow">
			{#if single}
				{tr('Contents')}
			{:else}
				{tr(
					allPaths.length === 1
						? 'Contents · {size} of {count} file · {selectedBytes}'
						: 'Contents · {size} of {count} files · {selectedBytes}',
					{
						size: selected.size,
						count: allPaths.length,
						selectedBytes: formatBytes(selectedBytes)
					}
				)}
			{/if}
		</h2>
		{#if !single && allPaths.length}
			<div class="tools">
				<Button size="sm" variant="ghost" onclick={() => setSelection(allPaths)}>
					{tr('Select all')}
				</Button>
				<Button size="sm" variant="ghost" onclick={() => setSelection([])}>
					{tr('Select none')}
				</Button>
			</div>
		{/if}
	</header>
	{#if files.length > 1}
		<p class="muted small">
			{tr('Showing “{name}”. Other archives are extracted in full.', { name: file?.name })}
		</p>
	{/if}
	{#if loading}<p class="muted" aria-live="polite">{tr('Reading the archive…')}</p>{/if}
	{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}
	{#if encrypted}
		<p class="note" role="status">
			<Icon name="lock" size={16} />
			{tr('This archive is password-protected — enter its password in Options.')}
		</p>
	{/if}
	{#if single}
		<p>
			{tr('This gzip file holds one file:')} <strong><bdi>{single.name}</bdi></strong>
			<span class="muted mono">(<bdi>{formatBytes(single.size)}</bdi>)</span>
		</p>
	{:else if tree.children?.length}
		<ul class="tree" aria-label={tr('Files in the archive')}>
			{#each tree.children as c (c.path)}{@render node(c, 0)}{/each}
		</ul>
		{#if selected.size === 0}
			<p class="note">{tr('Nothing is selected — tick at least one file to extract.')}</p>
		{/if}
	{:else if !loading && !error}
		{#if entries.length}
			<p class="muted">
				{tr('This archive only holds folders{value}.', {
					value: params.skipHidden === false ? '' : ' ' + tr('or system files')
				})}
			</p>
		{:else}
			<p class="err" role="alert">
				{tr('No files could be read from “{name}” — it is empty or damaged.', { name: file?.name })}
			</p>
		{/if}
	{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.tools {
		display: flex;
		gap: 4px;
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		color: var(--danger);
	}
	.note {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.tree,
	.tree ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.tree {
		max-height: 420px;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: 6px;
		background: var(--bg);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 36px;
		border-radius: 8px;
	}
	.row:hover {
		background: var(--tile);
	}
	.tw {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		flex: none;
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
		border-radius: 6px;
	}
	label {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		flex: 1;
		cursor: pointer;
		font-size: var(--fs-14);
		color: var(--text);
	}
	label :global(svg) {
		flex: none;
		color: var(--muted);
	}
	input[type='checkbox'] {
		width: 18px;
		height: 18px;
		flex: none;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.meta {
		flex: none;
		font-size: var(--fs-12);
		color: var(--muted);
		padding-inline-end: 6px;
	}
</style>
