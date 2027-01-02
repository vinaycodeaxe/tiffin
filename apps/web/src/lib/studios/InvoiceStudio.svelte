<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { messageDescription, phrase, type UiMessage, formatBytes } from '@tiffin/core';
	import {
		amountInWords,
		computeTotals,
		currency,
		CURRENCIES,
		DEFAULT_GST_RATE,
		docTitle,
		gstRatesFor,
		gstRateNote,
		money,
		normalizeDoc,
		STATES,
		validateGstin,
		type DocKind,
		type InvoiceDoc,
		type LineItem
	} from '@tiffin/tools/lib/invoice';
	import { validUpi } from '@tiffin/tools/lib/upi';
	import { csvNumber } from '@tiffin/tools/lib/money';
	import { loadAhead } from '#lib/ahead.js';
	import { near } from '#lib/near.js';
	import { loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import { download } from '#lib/files.js';
	import { clearDetails, onInvoices } from '#lib/storage/invoices.js';
	import {
		deleteDraft,
		listDrafts,
		newDoc,
		rememberNumber,
		saveDraft,
		saveProfile,
		type Draft
	} from '#lib/stores/invoices.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmButton from '#lib/ui/ConfirmButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import Billing from './business/Billing.svelte';
	import SignaturePad from './SignaturePad.svelte';
	import type { Signature } from './signature';

	let doc = $state<InvoiceDoc>(newDoc('invoice'));
	let draftId = $state<string>(crypto.randomUUID());
	let drafts = $state<Draft[]>([]);
	let signing = $state(false);
	let preview: HTMLCanvasElement | undefined = $state();
	let previewError = $state<UiMessage | null>(null);
	let pages = $state(0);
	let rendering = $state(false);
	let saving = $state(false);
	/** On a phone the preview is below the whole form. It's only drawn when it's about to be seen. */
	let seen = $state(false);
	let dirty = $state(false);
	/** Erased in another tab. This document stays on the screen, but isn't stored again until it's edited. */
	let erased = $state(false);
	let workspace = $state<'standard' | 'hourly' | 'credit'>('standard');

	const cur = $derived(currency(doc.currency));
	const totals = $derived(computeTotals(doc));
	// A credit can copy these values explicitly. No private editor binds to the autosaved doc.
	const source = $derived(
		workspace === 'credit' &&
			doc.kind === 'invoice' &&
			doc.number.trim() &&
			Number.isSafeInteger(totals.total) &&
			totals.total > 0
			? {
					number: doc.number,
					date: doc.date,
					code: cur.code,
					total: csvNumber(totals.total / 10 ** cur.decimals, cur.decimals),
					from: [doc.seller.name, doc.seller.address].filter(Boolean).join('\n'),
					to: [doc.buyer.name, doc.buyer.address].filter(Boolean).join('\n')
				}
			: null
	);
	const fmt = (minor: number) =>
		money(minor, cur, cur.code === 'INR' ? doc.words : 'international');
	const words = $derived(
		amountInWords(doc.kind === 'receipt' ? totals.paid : totals.total, cur, doc.words)
	);
	const sellerGst = $derived(validateGstin(doc.seller.gstin, tr));
	const buyerGst = $derived(validateGstin(doc.buyer.gstin, tr));
	const upiOk = $derived(!doc.upi.trim() || validUpi(doc.upi));
	const fileName = $derived(
		`${docTitle(doc).replace(/\s+/g, '-')}-${doc.number.replace(/[^\w.-]+/g, '-') || 'draft'}.pdf`
	);

	onMount(() => {
		const list = async () => (drafts = await listDrafts());
		void list();
		const stop = loadAhead(pdfWriter);
		const quiet = onInvoices((change) => {
			if (change === 'erased') {
				forget();
				drafts = [];
				dirty = false;
				erased = true;
			} else void list();
		});
		return () => {
			stop();
			quiet();
		};
	});

	// Auto-fill state and place of supply from GSTINs.
	$effect(() => {
		if (sellerGst.ok && sellerGst.state && !doc.seller.state) doc.seller.state = sellerGst.state;
	});
	$effect(() => {
		if (buyerGst.ok && buyerGst.state && !doc.buyer.state) doc.buyer.state = buyerGst.state;
	});

	// Autosave once the document has some content: when typing stops, or at once when it's left.
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let waiting: { id: string; snapshot: InvoiceDoc } | undefined;
	$effect(() => {
		const snapshot = $state.snapshot(doc);
		const id = draftId;
		erased = false;
		if (waiting?.id !== id) flush();
		const meaningful = snapshot.buyer.name || snapshot.items.some((i) => i.description || i.rate);
		if (!meaningful) return;
		dirty = true;
		clearTimeout(saveTimer);
		waiting = { id, snapshot };
		saveTimer = setTimeout(flush, 700);
	});

	function forget() {
		clearTimeout(saveTimer);
		waiting = undefined;
	}

	function flush() {
		const last = waiting;
		forget();
		if (last) void store(last.id, last.snapshot);
	}

	async function store(id: string, snapshot: InvoiceDoc) {
		saveProfile(snapshot);
		const saved = await saveDraft(id, snapshot).catch(() => null);
		if (erased) {
			// That happened while this was being saved, so some of it may have been stored afterwards.
			clearDetails();
			await deleteDraft(id).catch(() => {});
		} else if (saved) {
			drafts = [saved, ...drafts.filter((d) => d.id !== id)];
			if (!waiting) dirty = false;
		}
	}

	/** With a PDF engine of more than 200 KB. */
	const pdfWriter = () => import('@tiffin/tools/lib/invoice-pdf');

	// Live preview: build the real PDF and render page 1. A newer one stops the one before.
	let previewing: AbortController | undefined;
	/** What it shows now. */
	let shown = '';
	$effect(() => {
		const canvas = preview;
		if (!canvas || !seen) return;
		const snapshot = $state.snapshot(doc);
		const timer = setTimeout(() => void renderPreview(snapshot, canvas), 350);
		return () => clearTimeout(timer);
	});

	async function renderPreview(snapshot: InvoiceDoc, canvas: HTMLCanvasElement) {
		previewing?.abort();
		const { signal } = (previewing = new AbortController());
		const wanted = JSON.stringify(snapshot);
		rendering = wanted !== shown;
		if (!rendering) {
			previewError = null;
			return;
		}
		try {
			const [{ invoicePdf }, { openPdfjs, closePdfjs, renderPage }] = await Promise.all([
				pdfWriter(),
				import('@tiffin/tools/lib/pdfjs')
			]);
			const bytes = await invoicePdf(snapshot, { assetUrl });
			const pdf = await openPdfjs(bytes, 'preview.pdf', assetUrl, undefined, { signal });
			try {
				const { width } = (await pdf.getPage(1)).getViewport({ scale: 1 });
				const scale = (Math.min(2, window.devicePixelRatio || 1) * 700) / width;
				const { canvas: drawn } = await renderPage(pdf, 1, 72 * scale, { signal });
				if (signal.aborted) return;
				pages = pdf.numPages;
				canvas.width = drawn.width;
				canvas.height = drawn.height;
				canvas.getContext('2d')!.drawImage(drawn, 0, 0);
				drawn.width = drawn.height = 0;
				previewError = null;
				shown = wanted;
			} finally {
				await closePdfjs(pdf);
			}
		} catch (e) {
			if (!signal.aborted) previewError = loadError(e);
		} finally {
			if (!signal.aborted) rendering = false;
		}
	}

	onDestroy(() => {
		flush();
		previewing?.abort();
	});

	async function downloadPdf() {
		if (saving) return;
		// Stored now, not once the PDF is ready: by then another document can be open, or everything erased.
		const snapshot = $state.snapshot(doc);
		const name = fileName;
		if (!erased) {
			rememberNumber(snapshot.kind, snapshot.number);
			waiting = { id: draftId, snapshot };
			flush();
		}
		saving = true;
		try {
			const { invoicePdf } = await pdfWriter();
			const bytes = await invoicePdf(snapshot, { assetUrl });
			download({
				name,
				type: 'application/pdf',
				blob: new Blob([bytes as BlobPart], { type: 'application/pdf' })
			});
		} catch (e) {
			toasts.show({
				kind: 'error',
				title: "Couldn't create the PDF",
				body: messageDescription(e)
			});
		} finally {
			saving = false;
		}
	}

	function start(kind: DocKind) {
		// A new document has the business details as they were stored last.
		flush();
		doc = newDoc(kind);
		draftId = crypto.randomUUID();
	}

	/** Lakh/crore words are an Indian convention: other currencies switch to million/billion (and back). */
	function setCurrency(code: string) {
		if (code === doc.currency) return;
		doc.currency = code;
		doc.words = code === 'INR' ? 'indian' : 'international';
	}

	function setKind(kind: DocKind) {
		if (kind === doc.kind) return;
		const fresh = newDoc(kind);
		doc.kind = kind;
		doc.number = fresh.number;
		if (kind === 'receipt') doc.dueDate = '';
		else if (!doc.dueDate) doc.dueDate = fresh.dueDate;
	}

	function open(d: Draft) {
		// The list doesn't have the last changes to it yet.
		if (d.id === draftId && dirty) return;
		doc = normalizeDoc(d.doc);
		draftId = d.id;
	}

	function duplicate() {
		const copy = normalizeDoc($state.snapshot(doc));
		copy.number = newDoc(copy.kind).number;
		copy.date = newDoc(copy.kind).date;
		doc = copy;
		draftId = crypto.randomUUID();
		toasts.show({
			kind: 'success',
			title: 'Copied into a new document',
			body: phrase('Number {number}', { number: copy.number })
		});
	}

	async function remove(d: Draft) {
		if (waiting?.id === d.id) {
			forget();
			dirty = false;
		}
		await deleteDraft(d.id).catch(() => {});
		drafts = drafts.filter((x) => x.id !== d.id);
		if (d.id === draftId) start(doc.kind);
	}

	function exportJson() {
		const json = JSON.stringify($state.snapshot(doc), null, 2);
		download({
			name: fileName.replace(/\.pdf$/, '.json'),
			type: 'application/json',
			blob: new Blob([json], { type: 'application/json' })
		});
	}

	async function importJson(file: File | undefined) {
		if (!file) return;
		try {
			doc = normalizeDoc(JSON.parse(await file.text()));
			draftId = crypto.randomUUID();
			toasts.show({ kind: 'success', title: 'Invoice imported', body: file.name });
		} catch (e) {
			toasts.show({
				kind: 'error',
				title: "Couldn't import that file",
				body: messageDescription(e)
			});
		}
	}

	/** Downscale a picked image and keep it as a PNG data URL (stays in the draft and the JSON export). */
	async function imageDataUrl(blob: Blob, max: number): Promise<string> {
		const bmp = await createImageBitmap(blob);
		const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
		const c = document.createElement('canvas');
		c.width = Math.max(1, Math.round(bmp.width * s));
		c.height = Math.max(1, Math.round(bmp.height * s));
		c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
		bmp.close();
		return c.toDataURL('image/png');
	}

	async function pickLogo(file: File | undefined) {
		if (!file) return;
		try {
			doc.logo = await imageDataUrl(file, 600);
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't read that image",
				body: 'Use a PNG or JPG logo.'
			});
		}
	}

	async function onSignature(s: Signature) {
		signing = false;
		doc.signature = await imageDataUrl(s.blob, 600);
		URL.revokeObjectURL(s.url);
	}

	function addItem() {
		const last = doc.items[doc.items.length - 1];
		doc.items.push({
			description: '',
			hsn: '',
			qty: 1,
			unit: last?.unit ?? '',
			rate: 0,
			discount: 0,
			tax: last?.tax ?? (doc.gst ? DEFAULT_GST_RATE : 0)
		});
	}

	function removeItem(i: number) {
		doc.items.splice(i, 1);
		if (!doc.items.length) addItem();
	}

	function moveItem(i: number, by: number) {
		const j = i + by;
		if (j < 0 || j >= doc.items.length) return;
		const [it] = doc.items.splice(i, 1);
		doc.items.splice(j, 0, it as LineItem);
	}

	const KINDS: { value: DocKind; label: string }[] = [
		{ value: 'invoice', label: 'Invoice' },
		{ value: 'quotation', label: 'Quotation' },
		{ value: 'proforma', label: 'Proforma' },
		{ value: 'receipt', label: 'Receipt' }
	];
	const ago = (t: number) =>
		new Date(t).toLocaleString(language.intl, { dateStyle: 'medium', timeStyle: 'short' });
</script>

<svelte:document onvisibilitychange={() => document.visibilityState === 'hidden' && flush()} />

<datalist id="gst-rates">
	{#each gstRatesFor(doc.date) as r (r.rate)}<option
			value={r.rate}
			label="{tr(r.label)} · {tr(r.note)}"
		></option>{/each}
</datalist>

<div class="workspaces no-print">
	<Segmented
		label={tr('Invoice workspace')}
		bind:value={workspace}
		options={[
			{ value: 'standard', label: 'Standard documents' },
			{ value: 'hourly', label: 'Hourly invoice' },
			{ value: 'credit', label: 'Credit note' }
		]}
	/>
	<p class="muted">
		{#if workspace === 'standard'}
			{tr(
				'Standard documents save drafts and business details in this browser. Choose Hourly invoice or Credit note before entering private work.'
			)}
		{:else}
			{tr(
				'Private workspace: no draft, profile or number is saved. Download or print before switching views or leaving. Your standard document is unchanged.'
			)}
		{/if}
	</p>
</div>

{#if workspace !== 'standard'}
	{#key workspace}
		<Billing mode={workspace} {source} />
	{/key}
{/if}

<div class="studio" hidden={workspace !== 'standard'}>
	<div class="form">
		<section class="card pane" aria-labelledby="inv-doc-h">
			<div class="row between">
				<h2 id="inv-doc-h" class="h">{tr('Document')}</h2>
				<div class="row">
					<Button size="sm" variant="ghost" icon="plus" onclick={() => start(doc.kind)}>
						{tr('New')}
					</Button>
					<Button size="sm" variant="ghost" icon="copy" onclick={duplicate}>
						{tr('Duplicate')}
					</Button>
				</div>
			</div>
			<Segmented
				label={tr('Document type')}
				bind:value={() => doc.kind, (v) => setKind(v)}
				options={KINDS}
			/>
			<div class="grid3">
				<label class="field">
					<span class="label">
						{tr('{value} number', {
							value:
								doc.kind === 'quotation'
									? tr('Quotation')
									: doc.kind === 'receipt'
										? tr('Receipt')
										: tr('Invoice')
						})}
					</span>
					<input
						dir="ltr"
						id="inv-number"
						class="input mono"
						bind:value={doc.number}
						autocomplete="off"
					/>
				</label>
				<label class="field">
					<span class="label">{tr('Date')}</span>
					<input class="input" type="date" bind:value={doc.date} />
				</label>
				{#if doc.kind !== 'receipt'}
					<label class="field">
						<span class="label">
							{doc.kind === 'quotation' ? tr('Valid until') : tr('Due date')}
						</span>
						<input class="input" type="date" bind:value={doc.dueDate} />
					</label>
				{/if}
				<label class="field">
					<span class="label">{tr('Currency')}</span>
					<select class="input" bind:value={() => doc.currency, setCurrency}>
						{#each CURRENCIES as c (c.code)}<option value={c.code}>
								{c.code} · {tr(c.major[1])}
							</option>{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">{tr('Amount in words')}</span>
					<select class="input" bind:value={doc.words}>
						<option value="indian">{tr('Lakh / crore')}</option>
						<option value="international">{tr('Million / billion')}</option>
					</select>
				</label>
				<label class="field">
					<span class="label">{tr('Accent colour')}</span>
					<input class="color" type="color" bind:value={doc.accent} />
				</label>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={doc.gst} />
				{tr('Indian GST (CGST/SGST/IGST, GSTIN, HSN/SAC)')}
			</label>
			{#if !doc.gst}
				<label class="field narrow">
					<span class="label">{tr('Tax name')}</span>
					<input class="input" bind:value={doc.taxLabel} placeholder="VAT" />
				</label>
			{/if}
		</section>

		<section class="card pane" aria-labelledby="inv-seller-h">
			<h2 id="inv-seller-h" class="h">{tr('Your business')}</h2>
			<div class="grid2">
				<label class="field">
					<span class="label">{tr('Business name')}</span>
					<input
						id="inv-seller-name"
						class="input"
						bind:value={doc.seller.name}
						autocomplete="organization"
					/>
				</label>
				{#if doc.gst}
					<label class="field">
						<span class="label">GSTIN</span>
						<input
							dir="ltr"
							class="input mono"
							bind:value={doc.seller.gstin}
							aria-invalid={!sellerGst.ok}
							aria-describedby="seller-gst-msg"
							autocomplete="off"
						/>
						<span id="seller-gst-msg" class="msg">{tr(sellerGst.message ?? '')}</span>
					</label>
				{/if}
			</div>
			<label class="field">
				<span class="label">{tr('Address')}</span>
				<textarea dir="auto" class="input" rows="3" bind:value={doc.seller.address}></textarea>
			</label>
			<div class="grid3">
				{#if doc.gst}
					<label class="field">
						<span class="label">{tr('State')}</span>
						<select class="input" bind:value={doc.seller.state}>
							<option value="">{tr('Choose…')}</option>
							{#each STATES as s (s.code)}<option value={s.code}>
									{s.code} · {tr(s.name)}
								</option>{/each}
						</select>
					</label>
				{/if}
				<label class="field">
					<span class="label">{tr('Phone')}</span>
					<input class="input" type="tel" bind:value={doc.seller.phone} autocomplete="tel" />
				</label>
				<label class="field">
					<span class="label">{tr('Email')}</span>
					<input class="input" type="email" bind:value={doc.seller.email} autocomplete="email" />
				</label>
			</div>
			<div class="row">
				<label class="file-btn">
					<Icon name="image-plus" size={16} />
					<span>{doc.logo ? tr('Change logo') : tr('Add logo')}</span>
					<input
						class="visually-hidden"
						type="file"
						accept="image/png,image/jpeg,image/webp"
						onchange={(e) => pickLogo(e.currentTarget.files?.[0])}
					/>
				</label>
				{#if doc.logo}
					<img class="logo" src={doc.logo} alt={tr('Logo preview')} />
					<Button size="sm" variant="ghost" icon="x" onclick={() => (doc.logo = '')}>
						{tr('Remove logo')}
					</Button>
				{/if}
			</div>
		</section>

		<section class="card pane" aria-labelledby="inv-buyer-h">
			<h2 id="inv-buyer-h" class="h">
				{doc.kind === 'receipt' ? tr('Received from') : tr('Customer')}
			</h2>
			<div class="grid2">
				<label class="field">
					<span class="label">{tr('Customer name')}</span>
					<input id="inv-buyer-name" class="input" bind:value={doc.buyer.name} autocomplete="off" />
				</label>
				{#if doc.gst}
					<label class="field">
						<span class="label">{tr('Customer GSTIN (optional)')}</span>
						<input
							dir="ltr"
							class="input mono"
							bind:value={doc.buyer.gstin}
							aria-invalid={!buyerGst.ok}
							aria-describedby="buyer-gst-msg"
							autocomplete="off"
						/>
						<span id="buyer-gst-msg" class="msg">{tr(buyerGst.message ?? '')}</span>
					</label>
				{/if}
			</div>
			<label class="field">
				<span class="label">{tr('Address')}</span>
				<textarea dir="auto" class="input" rows="3" bind:value={doc.buyer.address}></textarea>
			</label>
			<div class="grid3">
				{#if doc.gst}
					<label class="field">
						<span class="label">{tr('Customer state')}</span>
						<select class="input" bind:value={doc.buyer.state}>
							<option value="">{tr('Choose…')}</option>
							{#each STATES as s (s.code)}<option value={s.code}>
									{s.code} · {tr(s.name)}
								</option>{/each}
						</select>
					</label>
					<label class="field">
						<span class="label">{tr('Place of supply')}</span>
						<select id="inv-pos" class="input" bind:value={doc.placeOfSupply}>
							<option value="">{tr('Same as customer state')}</option>
							{#each STATES as s (s.code)}<option value={s.code}>
									{s.code} · {tr(s.name)}
								</option>{/each}
						</select>
					</label>
				{/if}
				<label class="field">
					<span class="label">{tr('Phone')}</span>
					<input class="input" type="tel" bind:value={doc.buyer.phone} autocomplete="off" />
				</label>
				<label class="field">
					<span class="label">{tr('Email')}</span>
					<input class="input" type="email" bind:value={doc.buyer.email} autocomplete="off" />
				</label>
			</div>
			<details>
				<summary>{tr('Different shipping address')}</summary>
				<label class="field">
					<span class="label">{tr('Ship to')}</span>
					<textarea dir="auto" class="input" rows="3" bind:value={doc.shipTo}></textarea>
				</label>
			</details>
			{#if doc.gst}
				<p class="muted small" aria-live="polite">
					{totals.split === 'intra'
						? tr('Same state: GST is split into CGST + SGST.')
						: tr('Different state or export: IGST applies.')}
				</p>
			{/if}
		</section>

		<section class="card pane" aria-labelledby="inv-items-h">
			<h2 id="inv-items-h" class="h">{tr('Items')}</h2>
			<ol class="items">
				{#each doc.items as it, i (i)}
					<li class="item">
						<div class="item-head">
							<span class="n mono">{i + 1}</span>
							<label class="field grow">
								<span class="label">{tr('Description')}</span>
								<input
									id="inv-item-{i}-desc"
									class="input"
									bind:value={it.description}
									autocomplete="off"
								/>
							</label>
							<div class="move">
								<Button
									size="sm"
									variant="ghost"
									aria-label={tr('Move item {index} up', { index: i + 1 })}
									onclick={() => moveItem(i, -1)}
									disabled={i === 0}
								>
									↑
								</Button>
								<Button
									size="sm"
									variant="ghost"
									aria-label={tr('Move item {index} down', { index: i + 1 })}
									onclick={() => moveItem(i, 1)}
									disabled={i === doc.items.length - 1}
								>
									↓
								</Button>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									aria-label={tr('Remove item {index}', { index: i + 1 })}
									onclick={() => removeItem(i)}
								></Button>
							</div>
						</div>
						<div class="item-grid">
							{#if doc.gst}
								<label class="field">
									<span class="label">HSN/SAC</span>
									<input
										dir="ltr"
										class="input mono"
										bind:value={it.hsn}
										inputmode="numeric"
										autocomplete="off"
									/>
								</label>
							{/if}
							<label class="field">
								<span class="label">{tr('Qty')}</span>
								<input
									id="inv-item-{i}-qty"
									class="input mono"
									type="number"
									min="0"
									step="any"
									bind:value={it.qty}
								/>
							</label>
							<label class="field">
								<span class="label">{tr('Unit')}</span>
								<input
									class="input"
									bind:value={it.unit}
									placeholder={tr('pcs')}
									autocomplete="off"
								/>
							</label>
							<label class="field">
								<span class="label">{tr('Rate ({code})', { code: cur.code })}</span>
								<input
									id="inv-item-{i}-rate"
									class="input mono"
									type="number"
									min="0"
									step="any"
									bind:value={it.rate}
								/>
							</label>
							<label class="field">
								<span class="label">{tr('Disc. %')}</span>
								<input
									class="input mono"
									type="number"
									min="0"
									max="100"
									step="any"
									bind:value={it.discount}
								/>
							</label>
							<label class="field">
								<span class="label">{doc.gst ? 'GST' : doc.taxLabel || tr('Tax')} %</span>
								<input
									id="inv-item-{i}-tax"
									class="input mono"
									type="number"
									min="0"
									max="100"
									step="any"
									list="gst-rates"
									bind:value={it.tax}
								/>
							</label>
							<p class="line-total">
								<span class="label">{tr('Amount')}</span>
								<span class="mono">{fmt(totals.lines[i]?.total ?? 0)}</span>
							</p>
						</div>
						{#if doc.gst && gstRateNote(Number(it.tax) || 0, doc.date)}
							<p class="rate-warn" role="status">
								<Icon name="info" size={14} />
								{gstRateNote(Number(it.tax) || 0, doc.date, undefined, tr)}
							</p>
						{/if}
					</li>
				{/each}
			</ol>
			<Button icon="plus" onclick={addItem}>{tr('Add item')}</Button>

			<div class="grid3">
				<label class="field">
					<span class="label">{tr('Other charges label')}</span>
					<input class="input" bind:value={doc.chargesLabel} />
				</label>
				<label class="field">
					<span class="label">{tr('Other charges ({code})', { code: cur.code })}</span>
					<input class="input mono" type="number" step="any" bind:value={doc.charges} />
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={doc.roundOff} />
					{tr('Round off the total')}
				</label>
			</div>
			{#if doc.kind !== 'quotation'}
				<div class="grid3">
					<label class="field">
						<span class="label">
							{doc.kind === 'receipt' ? tr('Amount received (blank = full)') : tr('Already paid')} ({cur.code})
						</span>
						<input
							class="input mono"
							type="number"
							min="0"
							step="any"
							bind:value={doc.amountPaid}
						/>
					</label>
					{#if doc.kind === 'receipt'}
						<label class="field">
							<span class="label">{tr('Paid by')}</span>
							<input
								class="input"
								bind:value={doc.paymentMethod}
								placeholder={tr('UPI, cash, bank transfer…')}
							/>
						</label>
						<label class="field">
							<span class="label">{tr('Reference')}</span>
							<input
								dir="ltr"
								class="input mono"
								bind:value={doc.paymentRef}
								placeholder={tr('UTR / cheque no.')}
							/>
						</label>
					{/if}
				</div>
			{/if}

			<dl class="totals" aria-live="polite">
				<div>
					<dt>{tr('Subtotal')}</dt>
					<dd>{fmt(totals.subtotal)}</dd>
				</div>
				{#if totals.discount}<div>
						<dt>{tr('Discount')}</dt>
						<dd><bdi dir="ltr">-{fmt(totals.discount)}</bdi></dd>
					</div>{/if}
				{#each totals.taxes as t (t.label)}<div>
						<dt>{tr(t.label)}</dt>
						<dd>{fmt(t.amount)}</dd>
					</div>{/each}
				{#if totals.charges}<div>
						<dt>{doc.chargesLabel || tr('Other charges')}</dt>
						<dd>{fmt(totals.charges)}</dd>
					</div>{/if}
				{#if totals.roundOff}<div>
						<dt>{tr('Round off')}</dt>
						<dd>{fmt(totals.roundOff)}</dd>
					</div>{/if}
				<div class="grand">
					<dt>{tr('Total')}</dt>
					<dd id="inv-total">{fmt(totals.total)}</dd>
				</div>
				{#if totals.paid && doc.kind !== 'receipt'}
					<div>
						<dt>{tr('Balance due')}</dt>
						<dd>{fmt(totals.balance)}</dd>
					</div>
				{/if}
			</dl>
			<p class="words" id="inv-words">{words}</p>
		</section>

		<section class="card pane" aria-labelledby="inv-pay-h">
			<h2 id="inv-pay-h" class="h">{tr('Payment details')}</h2>
			<div class="grid3">
				<label class="field">
					<span class="label">{tr('Account name')}</span>
					<input class="input" bind:value={doc.bank.name} autocomplete="off" />
				</label>
				<label class="field">
					<span class="label">{tr('Account number')}</span>
					<input
						dir="ltr"
						class="input mono"
						bind:value={doc.bank.account}
						inputmode="numeric"
						autocomplete="off"
					/>
				</label>
				<label class="field">
					<span class="label">IFSC</span>
					<input dir="ltr" class="input mono" bind:value={doc.bank.ifsc} autocomplete="off" />
				</label>
				<label class="field">
					<span class="label">{tr('Bank')}</span>
					<input class="input" bind:value={doc.bank.bank} autocomplete="off" />
				</label>
				<label class="field">
					<span class="label">{tr('Bank branch')}</span>
					<input class="input" bind:value={doc.bank.branch} autocomplete="off" />
				</label>
				<label class="field">
					<span class="label">{tr('SWIFT (international)')}</span>
					<input dir="ltr" class="input mono" bind:value={doc.bank.swift} autocomplete="off" />
				</label>
			</div>
			{#if cur.code === 'INR'}
				<div class="grid2">
					<label class="field">
						<span class="label">UPI ID</span>
						<input
							dir="ltr"
							id="inv-upi"
							class="input mono"
							bind:value={doc.upi}
							placeholder="yourname@okbank"
							aria-invalid={!upiOk}
							aria-describedby="upi-msg"
							autocomplete="off"
						/>
						<span id="upi-msg" class="msg">
							{upiOk ? '' : tr('A UPI ID looks like name@bank.')}
						</span>
					</label>
					<label class="check">
						<input type="checkbox" bind:checked={doc.showUpiQr} />
						{tr('Print a “scan to pay” UPI QR code')}
					</label>
				</div>
			{/if}
		</section>

		<section class="card pane" aria-labelledby="inv-notes-h">
			<h2 id="inv-notes-h" class="h">{tr('Notes, terms & signature')}</h2>
			<label class="field">
				<span class="label">{tr('Notes')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="2"
					bind:value={doc.notes}
					placeholder={tr('Thank you for your business!')}></textarea>
			</label>
			<label class="field">
				<span class="label">{tr('Terms & conditions')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="3"
					bind:value={doc.terms}
					placeholder={tr('Payment due within 15 days.')}></textarea>
			</label>
			<div class="row">
				<Button icon="pen-line" onclick={() => (signing = true)}>
					{doc.signature ? tr('Change signature') : tr('Add signature')}
				</Button>
				{#if doc.signature}
					<img class="sig" src={doc.signature} alt={tr('Signature preview')} />
					<Button size="sm" variant="ghost" icon="x" onclick={() => (doc.signature = '')}>
						{tr('Remove')}
					</Button>
				{/if}
				<label class="field grow">
					<span class="label">{tr('Signatory name')}</span>
					<input
						class="input"
						bind:value={doc.signatory}
						placeholder={tr('Authorised signatory')}
					/>
				</label>
			</div>
		</section>
	</div>

	<aside class="side">
		<section class="card pane sticky" aria-label={tr('Preview and download')}>
			<div class="row between">
				<h2 class="h">{tr(docTitle(doc))}</h2>
				<span class="muted small" aria-live="polite">
					{saving
						? tr('Preparing…')
						: rendering
							? tr('Updating…')
							: pages > 1
								? tr('Page 1 of {pages}', { pages })
								: ''}
				</span>
			</div>
			<div
				class="paper"
				role="img"
				aria-label={tr('Preview of page 1 of the PDF')}
				{@attach near((is) => (seen = is))}
			>
				<canvas bind:this={preview} aria-hidden="true"></canvas>
			</div>
			<LoadFailed
				bind:error={previewError}
				onretry={() => preview && void renderPreview($state.snapshot(doc), preview)}
			/>
			<Button variant="primary" size="lg" full icon="download" busy={saving} onclick={downloadPdf}>
				{tr('Download PDF')}
			</Button>
			<div class="row">
				<Button size="sm" variant="ghost" icon="file-down" onclick={exportJson}>
					{tr('Export JSON')}
				</Button>
				<label class="file-btn small-btn">
					<Icon name="upload" size={16} />
					<span>{tr('Import JSON')}</span>
					<input
						class="visually-hidden"
						type="file"
						accept="application/json,.json"
						onchange={(e) => importJson(e.currentTarget.files?.[0])}
					/>
				</label>
			</div>
			<p class="muted small">
				{#if erased}
					{tr('Not saved')}
				{:else}
					<Icon name="shield-check" size={14} />
					{tr('{value} Your business details are remembered for the next document.', {
						value: dirty ? tr('Saving…') : tr('Saved in this browser only.')
					})}
				{/if}
			</p>
			{#if drafts.length}
				<details class="drafts">
					<summary>{tr('Saved documents ({count})', { count: drafts.length })}</summary>
					<ul>
						{#each drafts as d (d.id)}
							<li class:current={d.id === draftId}>
								<button type="button" class="open" onclick={() => open(d)}>
									<strong><bdi>{d.doc.number || tr('Untitled')}</bdi></strong>
									<span class="muted">
										<bdi>{d.doc.buyer.name || tr('No customer')}</bdi> · {ago(d.updated)}
									</span>
								</button>
								<ConfirmButton
									size="sm"
									icon="trash"
									aria-label={tr('Delete {number}', { number: d.doc.number })}
									confirm={tr('Delete for good')}
									onconfirm={() => remove(d)}
								/>
							</li>
						{/each}
					</ul>
				</details>
			{/if}
			<p class="muted small">
				{tr('{new} of data · nothing is uploaded', {
					new: formatBytes(new Blob([JSON.stringify(doc)]).size)
				})}
			</p>
		</section>
	</aside>
</div>

{#if signing}
	<SignaturePad onsave={onSignature} onclose={() => (signing = false)} />
{/if}

<style>
	.workspaces {
		margin-bottom: var(--s-4);
		font-size: var(--fs-14);
	}
	.workspaces p {
		margin-top: var(--s-2);
	}
	.studio[hidden] {
		display: none;
	}
	.studio {
		display: grid;
		gap: var(--s-4);
		align-items: start;
	}
	@media (min-width: 1100px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) 420px;
		}
		.sticky {
			position: sticky;
			top: calc(var(--header-h) + 16px);
		}
	}
	.form,
	.side {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.between {
		justify-content: space-between;
	}
	.grid2,
	.grid3 {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		align-items: end;
	}
	.grid3 {
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
	}
	.field {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.grow {
		flex: 1;
		min-width: min(100%, 200px);
	}
	.narrow {
		max-width: 220px;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.msg {
		min-height: 16px;
		font-size: var(--fs-12);
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
	textarea.input {
		font-family: var(--font-ui);
		font-size: var(--fs-14);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.color {
		width: 100%;
		height: 44px;
		padding: 3px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
	}
	.file-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		padding: 0 12px;
		border-radius: var(--r-btn);
		border: 1px solid var(--line);
		background: var(--tile);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
	}
	.file-btn:focus-within {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.small-btn {
		min-height: 36px;
	}
	.logo,
	.sig {
		max-height: 48px;
		max-width: 160px;
		background: #fff;
		border-radius: 8px;
		padding: 4px;
		border: 1px solid var(--line);
	}
	details summary {
		cursor: pointer;
		font-weight: 600;
		font-size: var(--fs-14);
		min-height: 32px;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--s-3);
	}
	.item {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	.item-head {
		display: flex;
		align-items: end;
		gap: 8px;
	}
	@media (width < 400px) {
		.item-head {
			flex-wrap: wrap;
		}
		.item-head .grow {
			flex-basis: 70%;
		}
		.move {
			margin-inline-start: auto;
		}
	}
	.n {
		align-self: center;
		color: var(--muted);
		width: 1.5rem;
	}
	/* The description gives way to the move buttons, which are 44 px wide for fingers. */
	.item-head .grow {
		min-width: 0;
	}
	.move {
		display: flex;
		gap: 2px;
	}
	.item-grid {
		display: grid;
		gap: 8px;
		grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
		align-items: end;
	}
	.line-total {
		display: grid;
		gap: 4px;
		text-align: end;
		font-weight: 600;
		min-height: 44px;
		align-content: end;
	}
	.rate-warn {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-12);
		color: var(--warning);
	}
	.totals {
		margin: 0;
		display: grid;
		gap: 2px;
		justify-self: end;
		min-width: min(100%, 320px);
		font-size: var(--fs-14);
	}
	.totals div {
		display: flex;
		justify-content: space-between;
		gap: 24px;
		padding: 2px 0;
	}
	.totals dt {
		color: var(--muted);
	}
	.totals dd {
		margin: 0;
		font-family: var(--font-mono);
	}
	.totals .grand {
		border-top: 1px solid var(--line-strong);
		padding-top: 6px;
		font-weight: 700;
		font-size: var(--fs-16);
	}
	.totals .grand dt {
		color: var(--text);
	}
	.words {
		font-size: var(--fs-14);
		font-style: italic;
		text-align: end;
	}
	.paper {
		background: #fff;
		border-radius: 8px;
		box-shadow: var(--shadow-2);
		overflow: hidden;
		aspect-ratio: 210 / 297;
	}
	.paper canvas {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.drafts ul {
		list-style: none;
		margin: 8px 0 0;
		padding: 0;
		display: grid;
		gap: 4px;
		max-height: 260px;
		overflow: auto;
	}
	.drafts li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		border-radius: 10px;
		border: 1px solid var(--line);
	}
	.drafts li.current {
		border-color: var(--accent);
	}
	.open {
		flex: 1 1 140px;
		display: grid;
		text-align: start;
		gap: 2px;
		padding: 6px 10px;
		border: 0;
		background: none;
		color: var(--text);
		cursor: pointer;
		font-size: var(--fs-14);
		min-width: 0;
	}
	.open .muted {
		font-size: var(--fs-12);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (pointer: coarse) {
		details summary {
			min-height: 44px;
			padding-block: 10px;
		}
	}
</style>
