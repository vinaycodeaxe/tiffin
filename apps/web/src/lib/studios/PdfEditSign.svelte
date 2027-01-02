<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import {
		phrase,
		formatBytes,
		messageDescription,
		messageDetail,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import type { EditItem, FieldValue, FormField } from '@tiffin/tools/lib/pdf-edit';
	import { closePdfjs, openPdfjs, safeScale, type PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { assetUrl, link } from '#lib/paths.js';
	import { download } from '#lib/files.js';
	import { recordSuccess } from '#lib/engine/run.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { firstButton, focusFile, holdFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import SignaturePad from './SignaturePad.svelte';
	import { signaturePng, type Signature } from './signature';

	let { files = [] }: { files?: TFile[] } = $props();

	type Tool = 'select' | 'text' | 'date' | 'check' | 'sig';
	type Page = { n: number; w: number; h: number };
	type Item = {
		id: string;
		page: number;
		kind: 'text' | 'date' | 'check' | 'sig';
		x: number;
		y: number;
		w: number;
		h: number;
		text: string;
		size: number;
		color: string;
		/** Index into `signatures`. */ sig?: number;
	};

	let file = $state.raw<TFile | null>(null);
	let bytes = $state.raw<Uint8Array | null>(null);
	let doc = $state.raw<PDFDocumentProxy | null>(null);
	let docId = $state(0);
	let pages = $state.raw<Page[]>([]);
	let fields = $state.raw<FormField[]>([]);
	let original: Record<string, FieldValue> = {};
	let values = $state<Record<string, FieldValue>>({});
	let items = $state<Item[]>([]);
	let selected = $state<string | null>(null);
	let tool = $state<Tool>('select');
	let signatures = $state.raw<Signature[]>([]);
	let activeSig = $state.raw<Signature | null>(null);
	let padOpen = $state(false);
	let password = $state('');
	let needPassword = $state(false);
	let toolbar = $state<HTMLElement>();
	let unlock = $state<HTMLElement>();
	let passwordError = $state<UiMessage | null>(null);
	let loading = $state(false);
	let saving = $state(false);
	let error = $state<UiMessage | null>(null);
	/** What to know about a PDF that is digitally signed. */
	let signed = $state<UiMessage>();
	let flatten = $state(true);
	let ink = $state('#1d3fbf');
	let colW = $state(0);
	let history = $state.raw<Item[][]>([]);

	onMount(() => {
		const f = files.find((x) => x.type === 'application/pdf');
		if (f) void open(f);
		// A signature handed over from the signature extractor is ready to place.
		for (const s of files.filter((x) => x.type === 'image/png')) void addSignatureImage(s);
	});

	async function addSignatureImage(f: TFile) {
		try {
			const bmp = await createImageBitmap(f.blob);
			const ratio = bmp.width / bmp.height;
			bmp.close();
			const s: Signature = { blob: f.blob, url: URL.createObjectURL(f.blob), ratio };
			signatures = [...signatures, s];
			activeSig = s;
			tool = 'sig';
		} catch {
			// Not an image this browser can read: the signature pad is still there.
		}
	}

	onDestroy(() => {
		if (doc) void closePdfjs(doc);
		for (const s of signatures) URL.revokeObjectURL(s.url);
	});

	async function open(f: TFile, pw?: string) {
		loading = true;
		error = null;
		passwordError = null;
		try {
			const data = new Uint8Array(await f.blob.arrayBuffer());
			const pdf = await openPdfjs(data, f.name, assetUrl, pw);
			const list: Page[] = [];
			for (let n = 1; n <= pdf.numPages; n++) {
				const vp = (await pdf.getPage(n)).getViewport({ scale: 1 });
				list.push({ n, w: vp.width, h: vp.height });
			}
			const [{ loadPdf, mayBeSigned }, { readForm }, { SIGNED_COPY }] = await Promise.all([
				import('@tiffin/tools/lib/pdf'),
				import('@tiffin/tools/lib/pdf-edit'),
				import('@tiffin/tools/lib/pdf-review')
			]);
			const source = await loadPdf(data, f.name, pw);
			const form = readForm(source);
			if (doc) await closePdfjs(doc);
			doc = pdf;
			docId++;
			bytes = data;
			file = f;
			pages = list;
			fields = form;
			signed = mayBeSigned(source) ? SIGNED_COPY : undefined;
			original = Object.fromEntries(form.map((x) => [x.name, x.value]));
			values = { ...original };
			items = [];
			history = [];
			password = pw ?? '';
			needPassword = false;
		} catch (e) {
			const msg = (e as Error).message;
			if (/password-protected/.test(msg)) {
				file = f;
				needPassword = true;
				passwordError = pw ? "That password didn't work — check it and try again." : null;
			} else error = messageDetail(e);
		} finally {
			loading = false;
		}
	}

	async function onfiles(list: File[]) {
		const f = list[0];
		if (!f) return;
		const t = await toTFile(f);
		shelf.add([t]);
		await open(t);
	}

	function close() {
		if (doc) void closePdfjs(doc);
		doc = null;
		file = null;
		bytes = null;
		pages = [];
		fields = [];
		items = [];
		needPassword = false;
		void focusFile();
	}

	// Rendering: pages render when they scroll near the viewport.
	function lazy(canvas: HTMLCanvasElement, n: number) {
		let done = false;
		const io = new IntersectionObserver(
			(entries) => {
				if (done || !entries.some((e) => e.isIntersecting)) return;
				done = true;
				io.disconnect();
				void paint(canvas, n);
			},
			{ rootMargin: '800px 0px' }
		);
		io.observe(canvas);
		return { destroy: () => io.disconnect() };
	}

	async function paint(canvas: HTMLCanvasElement, n: number) {
		const d = doc;
		if (!d) return;
		const page = await d.getPage(n);
		const base = page.getViewport({ scale: 1 });
		const cssW = canvas.getBoundingClientRect().width || colW || 800;
		const scale = safeScale(
			base.width,
			base.height,
			(cssW / base.width) * Math.min(2, devicePixelRatio || 1),
			12_000_000,
			4096
		);
		const viewport = page.getViewport({ scale });
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		const ctx = canvas.getContext('2d', { alpha: false });
		if (!ctx) return;
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		await page.render({ canvas, viewport }).promise.catch(() => {});
	}

	// Editing
	const pageOf = (n: number) => pages[n - 1]!;
	function snapshot() {
		history = [...history.slice(-49), $state.snapshot(items)];
	}
	function undo() {
		const prev = history.at(-1);
		history = history.slice(0, -1);
		if (prev) {
			items = prev;
			selected = null;
		}
	}
	function clamp(it: Item) {
		const p = pageOf(it.page);
		it.w = Math.min(it.w, p.w);
		it.h = Math.min(it.h, p.h);
		it.x = Math.max(0, Math.min(p.w - it.w, it.x));
		it.y = Math.max(0, Math.min(p.h - it.h, it.y));
	}

	function place(e: PointerEvent, p: Page) {
		if (e.target !== e.currentTarget) return;
		if (tool === 'select') {
			selected = null;
			return;
		}
		if (tool === 'sig' && !activeSig) {
			padOpen = true;
			return;
		}
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const k = r.width / p.w;
		void add(p.n, (e.clientX - r.left) / k, (e.clientY - r.top) / k);
	}

	async function add(page: number, x: number, y: number) {
		snapshot();
		const id = crypto.randomUUID();
		let it: Item;
		if (tool === 'sig' && activeSig) {
			const w = 150;
			const h = w / activeSig.ratio;
			it = {
				id,
				page,
				kind: 'sig',
				x: x - w / 2,
				y: y - h / 2,
				w,
				h,
				text: '',
				size: 0,
				color: ink,
				sig: signatures.indexOf(activeSig)
			};
		} else if (tool === 'check') {
			it = {
				id,
				page,
				kind: 'check',
				x: x - 7,
				y: y - 7,
				w: 14,
				h: 14,
				text: '',
				size: 14,
				color: ink
			};
		} else {
			const size = 12;
			const text =
				tool === 'date'
					? new Date().toLocaleDateString('en-GB', {
							day: 'numeric',
							month: 'short',
							year: 'numeric'
						})
					: '';
			it = {
				id,
				page,
				kind: tool === 'date' ? 'date' : 'text',
				x,
				y: y - size * 0.7,
				w: tool === 'date' ? 90 : 180,
				h: size * 1.4,
				text,
				size,
				color: ink
			};
		}
		items.push(it);
		clamp(items[items.length - 1]!);
		selected = id;
		const kind = tool;
		tool = 'select';
		await tick();
		const el = document.querySelector<HTMLElement>(
			`[data-item="${id}"] ${kind === 'text' ? 'input' : ''}`.trim()
		);
		el?.focus();
	}

	function remove(id: string) {
		snapshot();
		items = items.filter((i) => i.id !== id);
		selected = null;
	}

	function resizeText(it: Item, delta: number) {
		snapshot();
		it.size = Math.max(6, Math.min(72, it.size + delta));
		if (it.kind === 'check') it.w = it.h = it.size;
		else it.h = it.size * 1.4;
		clamp(it);
	}

	let drag: {
		id: string;
		mode: 'move' | 'resize';
		sx: number;
		sy: number;
		ox: number;
		oy: number;
		ow: number;
		oh: number;
		k: number;
	} | null = null;

	function startDrag(e: PointerEvent, it: Item, mode: 'move' | 'resize') {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		const pageEl = (e.currentTarget as HTMLElement).closest('.page');
		if (!pageEl) return;
		snapshot();
		drag = {
			id: it.id,
			mode,
			sx: e.clientX,
			sy: e.clientY,
			ox: it.x,
			oy: it.y,
			ow: it.w,
			oh: it.h,
			k: pageEl.getBoundingClientRect().width / pageOf(it.page).w
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		selected = it.id;
	}

	function dragMove(e: PointerEvent) {
		if (!drag) return;
		const it = items.find((i) => i.id === drag!.id);
		if (!it) return;
		const dx = (e.clientX - drag.sx) / drag.k;
		const dy = (e.clientY - drag.sy) / drag.k;
		if (drag.mode === 'move') {
			it.x = drag.ox + dx;
			it.y = drag.oy + dy;
		} else if (it.kind === 'sig') {
			it.w = Math.max(24, drag.ow + dx);
			it.h = (it.w * drag.oh) / drag.ow;
		} else if (it.kind === 'check') {
			it.w = it.h = it.size = Math.max(8, drag.ow + dx);
		} else {
			it.w = Math.max(30, drag.ow + dx);
		}
		clamp(it);
	}

	function endDrag() {
		drag = null;
	}

	function itemKey(e: KeyboardEvent, it: Item) {
		const typing = (e.target as HTMLElement).tagName === 'INPUT';
		if ((e.key === 'Delete' || (e.key === 'Backspace' && !typing)) && !(typing && it.text)) {
			e.preventDefault();
			remove(it.id);
			return;
		}
		if (typing) return;
		const step = e.shiftKey ? 10 : 1;
		const d = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		}[e.key];
		if (!d) return;
		e.preventDefault();
		it.x += d[0]!;
		it.y += d[1]!;
		clamp(it);
	}

	function onWindowKey(e: KeyboardEvent) {
		if (
			(e.metaKey || e.ctrlKey) &&
			e.key === 'z' &&
			!(e.target as HTMLElement).matches('input, textarea')
		) {
			e.preventDefault();
			undo();
		} else if (e.key === 'Escape') {
			tool = 'select';
			selected = null;
		}
	}

	function chooseTool(t: Tool) {
		if (t === 'sig' && !activeSig) {
			padOpen = true;
			return;
		}
		tool = tool === t ? 'select' : t;
	}

	function onSignature(s: Signature) {
		signatures = [...signatures, s];
		activeSig = s;
		tool = 'sig';
		toasts.show({
			kind: 'info',
			title: 'Signature ready',
			body: 'Click on the page where you want to sign.'
		});
	}

	const changedValues = $derived(
		Object.fromEntries(
			Object.entries(values).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(original[k]))
		)
	);
	const dirty = $derived(
		items.some((i) => i.kind === 'sig' || i.kind === 'check' || i.text.trim()) ||
			Object.keys(changedValues).length > 0
	);

	async function save() {
		if (!file || !bytes) return;
		saving = true;
		error = null;
		try {
			const { applyEdits } = await import('@tiffin/tools/lib/pdf-edit');
			const edits: EditItem[] = [];
			for (const it of items) {
				const sig = it.sig !== undefined ? signatures[it.sig] : undefined;
				if (it.kind === 'sig' && sig)
					edits.push({
						page: it.page,
						kind: 'image',
						x: it.x,
						y: it.y,
						w: it.w,
						h: it.h,
						png: await signaturePng(sig)
					});
				else if (it.kind === 'check')
					edits.push({
						page: it.page,
						kind: 'check',
						x: it.x,
						y: it.y,
						w: it.w,
						h: it.h,
						size: it.size,
						color: it.color
					});
				else if (it.text.trim())
					edits.push({
						page: it.page,
						kind: 'text',
						x: it.x,
						y: it.y,
						w: it.w,
						h: it.h,
						text: it.text,
						size: it.size,
						color: it.color
					});
			}
			const out = await applyEdits(bytes, file.name, {
				password: password || undefined,
				items: edits,
				values: $state.snapshot(changedValues),
				flatten: flatten && fields.length > 0,
				assets: { assetUrl }
			});
			const name = `${file.name.replace(/\.pdf$/i, '')}-signed.pdf`;
			const result: TFile = {
				name,
				type: 'application/pdf',
				blob: new Blob([out as BlobPart], { type: 'application/pdf' })
			};
			download(result);
			shelf.add([result], 'pdf.edit-sign');
			const milestone = recordSuccess({
				tools: ['pdf.edit-sign'],
				files: 1,
				inputBytes: bytes.length,
				outputBytes: out.length
			});
			if (milestone)
				toasts.show({
					kind: 'celebrate',
					title: milestone,
					body: 'Counted only in this browser.'
				});
			toasts.show({
				kind: 'success',
				title: 'Signed copy saved',
				body: phrase('{name} · {count}{value}', {
					name,
					count: formatBytes(out.length),
					value: password ? phrase(' · not password-protected') : ''
				})
			});
		} catch (e) {
			error = messageDescription(e);
		} finally {
			saving = false;
		}
	}

	const TOOLS: { id: Tool; label: string; icon: string }[] = [
		{ id: 'select', label: 'Select', icon: 'grip-vertical' },
		{ id: 'text', label: 'Text', icon: 'type' },
		{ id: 'date', label: 'Date', icon: 'pencil' },
		{ id: 'check', label: 'Tick', icon: 'check' },
		{ id: 'sig', label: 'Sign', icon: 'pen-line' }
	];
</script>

<svelte:window
	onkeydown={onWindowKey}
	onpointermove={dragMove}
	onpointerup={endDrag}
	onpointercancel={endDrag}
/>

{#if padOpen}
	<SignaturePad onsave={onSignature} onclose={() => (padOpen = false)} />
{/if}

{#if !file}
	<DropZone
		{onfiles}
		accept={['application/pdf', '.pdf']}
		multiple={false}
		variant="hero"
		title={signatures.length
			? tr('Your signature is ready — add the PDF to sign')
			: tr('Add a PDF')}
		hint={tr(
			'Fill form fields, type text, tick boxes and add your signature — the file never leaves this device'
		)}
		next={() => firstButton(toolbar) ?? unlock?.querySelector('input')}
	/>
	{#if loading}<p class="muted center">{tr('Opening…')}</p>{/if}
	{#if error}<p class="err" role="alert">
			<Icon name="triangle-exclamation-point" size={16} />
			{tr(error)}
		</p>{/if}
{:else if needPassword}
	<form
		class="card unlock"
		bind:this={unlock}
		{@attach holdFocus(() => firstButton(toolbar))}
		onsubmit={(e) => (e.preventDefault(), file && open(file, password))}
	>
		<Icon name="lock" size={24} />
		<h2>{tr('“{name}” is password-protected', { name: file.name })}</h2>
		<label class="field">
			<span>{tr('Password')}</span><input
				class="input"
				type="password"
				bind:value={password}
				autocomplete="off"
			/>
		</label>
		{#if passwordError}<p class="err" role="alert">{tr(passwordError)}</p>{/if}
		<div class="row">
			<Button variant="ghost" onclick={close}>{tr('Choose another file')}</Button>
			<Button variant="primary" type="submit" busy={loading} disabled={!password}>
				{tr('Unlock')}
			</Button>
		</div>
		<p class="muted small">{tr('The password is used only on this device to open the file.')}</p>
	</form>
{:else}
	<div class="editor">
		<div class="toolbar card" role="toolbar" aria-label={tr('Editing tools')} bind:this={toolbar}>
			<div class="tools">
				{#each TOOLS as t (t.id)}
					<button
						type="button"
						class="tool"
						aria-pressed={tool === t.id}
						onclick={() => chooseTool(t.id)}
					>
						<Icon name={t.icon} size={18} /><span>{tr(t.label)}</span>
					</button>
				{/each}
				{#if signatures.length}
					<button
						type="button"
						class="tool"
						onclick={() => (padOpen = true)}
						title={tr('Create another signature')}
					>
						<Icon name="plus" size={18} /><span class="visually-hidden">{tr('New signature')}</span>
					</button>
				{/if}
			</div>
			<div class="inks" role="radiogroup" aria-label={tr('Ink colour')}>
				<button
					type="button"
					role="radio"
					aria-checked={ink === '#1d3fbf'}
					class="ink"
					style:--c="#1d3fbf"
					onclick={() => (ink = '#1d3fbf')}
					aria-label={tr('Blue ink')}
				></button>
				<button
					type="button"
					role="radio"
					aria-checked={ink === '#111827'}
					class="ink"
					style:--c="#111827"
					onclick={() => (ink = '#111827')}
					aria-label={tr('Black ink')}
				></button>
			</div>
			<span class="grow"></span>
			<Button
				size="sm"
				variant="ghost"
				icon="undo-2"
				onclick={undo}
				disabled={!history.length}
				aria-label={tr('Undo')}
			></Button>
			<Button variant="primary" icon="download" busy={saving} onclick={save} disabled={!dirty}>
				{tr('Save PDF')}
			</Button>
		</div>

		<p class="hint muted" aria-live="polite">
			{#if tool === 'sig'}{tr('Click on a page to place your signature.')}
			{:else if tool === 'text'}{tr('Click where you want to type.')}
			{:else if tool === 'date'}{tr("Click where today's date should go.")}
			{:else if tool === 'check'}{tr('Click to place a tick.')}
			{:else}<strong><bdi>{file.name}</bdi></strong>
				{tr(
					pages.length === 1
						? '· {count} page · drag items to move, arrow keys to nudge, Delete to remove.'
						: '· {count} pages · drag items to move, arrow keys to nudge, Delete to remove.',
					{
						count: pages.length
					}
				)}{/if}
		</p>
		{#if signed}
			<p class="signed" role="status"><Icon name="info" size={16} /> {tr(signed)}</p>
		{/if}
		{#if error}<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(error)}
			</p>{/if}

		<div class="body">
			<div class="pages" bind:clientWidth={colW}>
				{#each pages as p (`${docId}-${p.n}`)}
					{@const k = colW / p.w}
					<div class="page" style:aspect-ratio="{p.w} / {p.h}" class:placing={tool !== 'select'}>
						<canvas use:lazy={p.n} aria-hidden="true"></canvas>
						<div
							class="layer"
							onpointerdown={(e) => place(e, p)}
							aria-label={tr('Page {count}', { count: p.n })}
							role="region"
						>
							{#each items.filter((i) => i.page === p.n) as it (it.id)}
								<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
								<div
									class="item {it.kind}"
									class:sel={selected === it.id}
									data-item={it.id}
									style:left="{(it.x / p.w) * 100}%"
									style:top="{(it.y / p.h) * 100}%"
									style:width="{(it.w / p.w) * 100}%"
									style:height="{(it.h / p.h) * 100}%"
									role="group"
									aria-label={tr('{value} on page {count}', {
										value:
											it.kind === 'sig'
												? tr('Signature')
												: it.kind === 'check'
													? tr('Tick')
													: tr('Text'),
										count: p.n
									})}
									tabindex={it.kind === 'text' || it.kind === 'date' ? -1 : 0}
									onkeydown={(e) => itemKey(e, it)}
									onpointerdown={(e) =>
										it.kind === 'sig' || it.kind === 'check'
											? startDrag(e, it, 'move')
											: (selected = it.id)}
									onfocusin={() => (selected = it.id)}
								>
									{#if it.kind === 'sig' && it.sig !== undefined && signatures[it.sig]}
										<img src={signatures[it.sig]!.url} alt="" draggable="false" />
									{:else if it.kind === 'check'}
										<span
											class="tick"
											style:font-size="{it.size * k}px"
											style:color={it.color}
											aria-hidden="true"
										>
											✔
										</span>
									{:else}
										<input
											bind:value={it.text}
											style:font-size="{it.size * k}px"
											style:color={it.color}
											placeholder={it.kind === 'date' ? tr('Date') : tr('Type here')}
											aria-label={tr('Text on page {count}', { count: p.n })}
											spellcheck="false"
										/>
									{/if}
									{#if selected === it.id}
										{#if it.kind === 'text' || it.kind === 'date'}
											<button
												type="button"
												class="grip"
												aria-label={tr('Move')}
												onpointerdown={(e) => startDrag(e, it, 'move')}
											>
												<Icon name="grip-vertical" size={14} />
											</button>
										{/if}
										<button
											type="button"
											class="resize"
											aria-label={tr('Resize')}
											onpointerdown={(e) => startDrag(e, it, 'resize')}
										></button>
										<div class="itembar">
											{#if it.kind !== 'sig'}
												<button
													type="button"
													onclick={() => resizeText(it, -2)}
													aria-label={tr('Smaller')}
												>
													{tr('A−')}
												</button>
												<button
													type="button"
													onclick={() => resizeText(it, 2)}
													aria-label={tr('Bigger')}
												>
													A+
												</button>
											{/if}
											<button type="button" onclick={() => remove(it.id)} aria-label={tr('Delete')}>
												<Icon name="trash" size={14} />
											</button>
										</div>
									{/if}
								</div>
							{/each}
						</div>
						<span class="pno" aria-hidden="true">{p.n}</span>
					</div>
				{/each}
			</div>

			<aside class="side">
				{#if fields.length}
					<section class="card panel" aria-labelledby="fields-h">
						<h2 id="fields-h" class="h">
							{tr('Form fields')} <span class="muted">({fields.length})</span>
						</h2>
						<div class="fields">
							{#each fields as f (f.name)}
								{#if f.kind === 'check'}
									<label class="check">
										<input
											type="checkbox"
											bind:checked={() => values[f.name] === true, (v) => (values[f.name] = v)}
											disabled={f.readOnly}
										/>
										<bdi>{f.name}</bdi>
									</label>
								{:else if f.kind === 'select'}
									<label class="field">
										<span><bdi>{f.name}</bdi></span>
										<select
											class="input"
											bind:value={() => String(values[f.name] ?? ''), (v) => (values[f.name] = v)}
											disabled={f.readOnly}
										>
											<option value="">—</option>
											{#each f.options ?? [] as o (o)}<option value={o}>{o}</option>{/each}
										</select>
									</label>
								{:else if f.kind === 'radio'}
									<fieldset class="field radio" disabled={f.readOnly}>
										<legend><bdi>{f.name}</bdi></legend>
										{#each f.options ?? [] as o (o)}<label class="check">
												<input
													type="radio"
													name="r-{f.name}"
													value={o}
													checked={values[f.name] === o}
													onchange={() => (values[f.name] = o)}
												/>
												{o}
											</label>{/each}
									</fieldset>
								{:else if f.kind === 'list'}
									<label class="field">
										<span><bdi>{f.name}</bdi></span>
										<select
											class="input"
											multiple
											bind:value={
												() => (Array.isArray(values[f.name]) ? (values[f.name] as string[]) : []),
												(v) => (values[f.name] = v)
											}
											disabled={f.readOnly}
										>
											{#each f.options ?? [] as o (o)}<option value={o}>{o}</option>{/each}
										</select>
									</label>
								{:else if f.multiline}
									<label class="field">
										<span><bdi>{f.name}</bdi></span><textarea
											dir="auto"
											class="input"
											rows="3"
											bind:value={() => String(values[f.name] ?? ''), (v) => (values[f.name] = v)}
											maxlength={f.maxLength}
											disabled={f.readOnly}></textarea>
									</label>
								{:else}
									<label class="field">
										<span><bdi>{f.name}</bdi></span><input
											class="input"
											bind:value={() => String(values[f.name] ?? ''), (v) => (values[f.name] = v)}
											maxlength={f.maxLength}
											disabled={f.readOnly}
										/>
									</label>
								{/if}
							{/each}
						</div>
						<label class="check">
							<input type="checkbox" bind:checked={flatten} />
							{tr('Lock answers (flatten form)')}
						</label>
					</section>
				{/if}
				<section class="card panel">
					<h2 class="h">{tr('Tips')}</h2>
					<ul class="tips muted">
						<li>{tr("Draw, type or upload a signature — it's never stored.")}</li>
						<li>
							{tr('Need pages removed or reordered first? Use')}
							<a href={link('/tools/organize-pages')}>
								{tr('Organize pages')}
							</a>.
						</li>
						<li>{tr('Saving makes a new copy; your original file is untouched.')}</li>
					</ul>
					<Button size="sm" variant="ghost" icon="x" onclick={close}>{tr('Close this PDF')}</Button>
				</section>
			</aside>
		</div>
	</div>
{/if}

<style>
	.center {
		text-align: center;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
	.unlock {
		max-width: 460px;
		margin: 0 auto;
		padding: var(--s-6);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		align-items: flex-start;
	}
	.unlock h2 {
		font-size: var(--fs-20);
	}
	.row {
		display: flex;
		gap: var(--s-2);
		justify-content: flex-end;
		width: 100%;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		font-size: var(--fs-14);
		font-weight: 550;
		border: 0;
		padding: 0;
		margin: 0;
	}
	.editor {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.toolbar {
		position: sticky;
		top: calc(var(--header-h) + 8px);
		z-index: 5;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		flex-wrap: wrap;
		padding: var(--s-2);
		background: var(--glass);
		backdrop-filter: blur(14px);
	}
	.tools {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.tool {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		padding: 0 12px;
		border: 1px solid transparent;
		border-radius: var(--r-btn);
		background: none;
		color: var(--muted);
		font-weight: 550;
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.tool:hover {
		color: var(--text);
		background: var(--tile);
	}
	.tool[aria-pressed='true'] {
		color: var(--text);
		background: var(--primary-soft);
		border-color: var(--primary);
	}
	.inks {
		display: flex;
		gap: 8px;
	}
	.ink {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 3px solid var(--surface);
		background: var(--c);
		box-shadow: 0 0 0 1px var(--line-strong);
		cursor: pointer;
	}
	.ink[aria-checked='true'] {
		box-shadow: 0 0 0 2px var(--primary);
	}
	.grow {
		flex: 1;
	}
	.hint {
		font-size: var(--fs-14);
		min-height: 22px;
	}
	.signed {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.signed > :global(svg) {
		flex: none;
	}
	.body {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 1000px) {
		.body {
			grid-template-columns: minmax(0, 1fr) 300px;
			align-items: start;
		}
		.side {
			position: sticky;
			top: calc(var(--header-h) + 80px);
		}
	}
	.pages {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		min-width: 0;
	}
	.page {
		position: relative;
		width: 100%;
		background: #fff;
		border-radius: 4px;
		box-shadow: var(--shadow-2);
		overflow: hidden;
	}
	.page canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.layer {
		position: absolute;
		inset: 0;
		touch-action: pan-y;
	}
	.placing .layer {
		cursor: crosshair;
	}
	.pno {
		position: absolute;
		right: 8px;
		bottom: 6px;
		font-size: var(--fs-12);
		color: #6b7280;
		font-family: var(--font-mono);
		pointer-events: none;
	}
	.item {
		position: absolute;
		touch-action: none;
		border-radius: 2px;
		outline: 1px dashed transparent;
	}
	.item:hover,
	.item.sel {
		outline-color: #1d3fbf88;
	}
	.item.sel {
		outline-style: solid;
		outline-width: 1.5px;
	}
	.item.sig,
	.item.check {
		cursor: move;
	}
	.item img {
		width: 100%;
		height: 100%;
		object-fit: fill;
		pointer-events: none;
		user-select: none;
	}
	.tick {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		line-height: 1;
		font-family: 'Zapf Dingbats', 'Segoe UI Symbol', sans-serif;
	}
	.item input {
		display: block;
		width: 100%;
		height: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		font-family: Helvetica, Arial, sans-serif;
		line-height: 1.4;
		outline: none;
	}
	.item input::placeholder {
		color: #1d3fbf66;
	}
	.grip {
		position: absolute;
		left: -22px;
		top: 50%;
		translate: 0 -50%;
		width: 20px;
		height: 24px;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 4px;
		background: #1d3fbf;
		color: #fff;
		cursor: move;
		touch-action: none;
	}
	.resize {
		position: absolute;
		right: -6px;
		bottom: -6px;
		width: 14px;
		height: 14px;
		border: 2px solid #fff;
		border-radius: 50%;
		background: #1d3fbf;
		cursor: nwse-resize;
		touch-action: none;
		padding: 0;
	}
	.itembar {
		position: absolute;
		bottom: calc(100% + 6px);
		left: 0;
		display: flex;
		gap: 2px;
		padding: 3px;
		background: #111827;
		border-radius: 8px;
		box-shadow: var(--shadow-2);
		white-space: nowrap;
	}
	.itembar button {
		min-width: 30px;
		height: 28px;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 6px;
		background: none;
		color: #fff;
		font-weight: 600;
		font-size: 12px;
		cursor: pointer;
	}
	.itembar button:hover {
		background: #ffffff22;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.panel {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.h {
		font-size: var(--fs-16);
	}
	.fields {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		max-height: 50vh;
		overflow: auto;
		padding-inline-end: 4px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.radio legend {
		margin-bottom: 4px;
	}
	.tips {
		margin: 0;
		padding-inline-start: 1.1em;
		font-size: var(--fs-14);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
</style>
