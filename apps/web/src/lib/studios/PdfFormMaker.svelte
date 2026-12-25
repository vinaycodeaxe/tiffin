<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import { phrase, renameFile, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import { visiblePage } from '@tiffin/tools/lib/pdf-edit';
	import {
		existingForm,
		FIELD_LIMIT,
		FIELD_SIZES,
		fieldProblems,
		fieldsFrom,
		findBlanks,
		fitArea,
		freeName,
		labelFor,
		makeForm,
		questionOf,
		textRuns,
		textSize,
		type Area,
		type FieldKind,
		type NewField,
		type PageText
	} from '@tiffin/tools/lib/pdf-form';
	import { available, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { pageTexts } from '@tiffin/tools/lib/pdfjs';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { fileError, openDocument, previewUrl } from './applicants/pdf';
	import PdfIntake from './PdfIntake.svelte';
	import PdfSheet from './PdfSheet.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const KINDS: { value: FieldKind; label: string }[] = [
		{ value: 'text', label: 'Text' },
		{ value: 'multiline', label: 'Long text' },
		{ value: 'check', label: 'Tick box' },
		{ value: 'choice', label: 'Single choice' },
		{ value: 'select', label: 'Drop-down' }
	];
	const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 24];
	const MM = 25.4 / 72;
	const kindName = (kind: FieldKind) => tr(KINDS.find((k) => k.value === kind)!.label);

	let documents = $state.raw<ReviewPdf[]>([]);
	let page = $state(1);
	let kind = $state<FieldKind>('text');
	let fields = $state.raw<NewField[]>([]);
	let past = $state.raw<NewField[][]>([]);
	let selected = $state<string>();
	let outline = $state(true);
	let cursor = $state<{ x: number; y: number }>();
	let draft = $state.raw<Area>();
	let output = $state.raw<TFile>();
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	let nameInput = $state<HTMLInputElement>();
	let texts: Record<number, PageText[]> = {};
	/** Stops reading the words of a file that is no longer open. */
	let reading = new AbortController();
	/** Fields still waiting for a name from the words around them. */
	let naming = $state(0);
	let lastChange = '';
	let count = 0;

	const source = $derived(documents[0]);
	const view = $derived(
		source && available(() => visiblePage(source.doc.getPage(page - 1), page - 1))
	);
	const present = $derived(source ? available(() => existingForm(source.doc)) : null);
	const onPage = $derived(fields.filter((f) => f.page === page - 1));
	const current = $derived(fields.find((f) => f.id === selected));
	/** The single-choice questions of the form, by what tells them apart. */
	const questions = $derived(
		new Map(fields.filter((f) => f.kind === 'choice').map((f) => [questionOf(f), f]))
	);
	const answersTo = (question: string) =>
		fields.filter((f) => f.kind === 'choice' && questionOf(f) === question);
	const problems = $derived(fieldProblems(fields, present?.names));
	const spot = $derived(cursor ?? { x: (view?.width ?? 0) / 2, y: (view?.height ?? 0) / 2 });

	function reset() {
		job?.abort();
		job = undefined;
		page = 1;
		kind = 'text';
		fields = [];
		past = [];
		selected = cursor = draft = output = undefined;
		outline = true;
		error = status = '';
		reading.abort();
		reading = new AbortController();
		naming = 0;
		texts = {};
		lastChange = '';
	}

	/** Repeated small moves of one field undo together. */
	function change(next: NewField[], what = '') {
		if (!what || what !== lastChange) past = [...past.slice(-99), fields];
		lastChange = what;
		fields = next;
		error = '';
	}

	const update = (id: string, more: Partial<NewField>, what = '') =>
		change(
			fields.map((f) => (f.id === id ? { ...f, ...more } : f)),
			what && `${what} ${id}`
		);

	function undo() {
		const before = past.at(-1);
		if (!before) return;
		past = past.slice(0, -1);
		fields = before;
		lastChange = '';
		if (!fields.some((f) => f.id === selected)) selected = undefined;
		status = uiLabel('Undid the last change.');
	}

	/**
	 * The words on the page, read once. Fields work without them, just with plainer names.
	 * Undefined when the file was replaced meanwhile.
	 */
	async function words(index: number): Promise<PageText[] | undefined> {
		if (texts[index]) return texts[index];
		const { signal } = reading;
		let found: PageText[] = [];
		try {
			const { doc, close } = await openDocument(source!.file, signal, { lenient: true });
			try {
				found = textRuns(await pageTexts(doc, index + 1));
			} finally {
				await close();
			}
			if (!signal.aborted) texts[index] = found;
		} catch {
			// Names come from the kind of field instead.
		}
		return signal.aborted ? undefined : found;
	}

	const fallbacks = () => ({
		text: tr('Text'),
		multiline: tr('Long text'),
		check: tr('Tick box'),
		choice: tr('Choice'),
		select: tr('List')
	});

	async function place(area: Area) {
		if (!view || job) return;
		if (fields.length >= FIELD_LIMIT) {
			error = phrase('A form can have up to {count} fields here.', { count: FIELD_LIMIT });
			return;
		}
		const index = page - 1;
		const box = fitArea(area, view);
		naming++;
		const runs = await words(index);
		if (!runs) return;
		naming--;
		const used = new Set([...(present?.names ?? []), ...fields.map((f) => f.name)]);
		const label = labelFor(runs, box, kind);
		const partner =
			kind === 'choice' && current?.kind === 'choice' && current.page === index
				? current
				: undefined;
		const others = partner ? answersTo(questionOf(partner)) : [];
		const field: NewField = {
			...box,
			id: `field-${++count}`,
			kind,
			group: kind === 'choice' ? (partner?.group ?? `question-${count}`) : undefined,
			page: index,
			name: partner
				? partner.name
				: freeName(
						kind === 'choice' ? labelFor(runs, box, 'text') : label,
						used,
						fallbacks()[kind]
					),
			label: partner?.label ?? '',
			required: partner?.required ?? false,
			options: kind === 'select' ? [tr('First answer'), tr('Second answer')] : [],
			option:
				kind === 'choice'
					? freeName(label, new Set(others.map((f) => f.option)), String(others.length + 1))
					: '',
			size: textSize(box.h)
		};
		change([...fields, field]);
		selected = field.id;
		status = phrase('Added “{name}” to page {page}.', { name: field.name, page: index + 1 });
		await tick();
	}

	/** Where a field of this kind goes when it is placed at a point. */
	function areaAt(x: number, y: number): Area {
		const { w, h } = FIELD_SIZES[kind];
		const small = kind === 'check' || kind === 'choice';
		return { x: small ? x - w / 2 : x, y: y - h / 2, w, h };
	}

	/** For people who don't use the page itself: below the last field, or at the cursor. */
	async function addNext() {
		const last = current?.page === page - 1 ? current : onPage.at(-1);
		const { w, h } = FIELD_SIZES[kind];
		await place(last ? { x: last.x, y: last.y + last.h + 14, w, h } : areaAt(spot.x, spot.y));
		nameInput?.focus();
		nameInput?.select();
	}

	async function find() {
		if (!source || !view) return;
		const index = page - 1;
		job = new AbortController();
		const { signal } = job;
		error = '';
		status = uiLabel('Looking for empty boxes and lines…');
		try {
			const runs = await words(index);
			if (signal.aborted || !runs) return;
			const blanks = findBlanks(source.doc.getPage(index), index, runs).filter(
				(blank) =>
					!onPage.some(
						(f) =>
							f.x < blank.x + blank.w &&
							blank.x < f.x + f.w &&
							f.y < blank.y + blank.h &&
							blank.y < f.y + f.h
					)
			);
			const used = new Set([...(present?.names ?? []), ...fields.map((f) => f.name)]);
			const found = fieldsFrom(blanks, index, used, fallbacks(), () => `field-${++count}`).slice(
				0,
				FIELD_LIMIT - fields.length
			);
			if (found.length) change([...fields, ...found]);
			status = found.length
				? phrase('Added {count} field(s). Check their names and kinds below.', {
						count: found.length
					})
				: uiLabel('No empty boxes or lines were found on this page. Place the fields yourself.');
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	async function remove(id: string) {
		const index = onPage.findIndex((f) => f.id === id);
		const next = onPage[index + 1] ?? onPage[index - 1];
		change(fields.filter((f) => f.id !== id));
		selected = next?.id;
		status = uiLabel('Field deleted.');
		// The focused button is gone, so move on to the next field or back to the page.
		await tick();
		const field = sheet?.querySelector<HTMLElement>('[aria-pressed="true"]');
		(field ?? sheet?.querySelector<HTMLElement>('.paper'))?.focus();
	}

	async function duplicate(original: NewField) {
		const choice = original.kind === 'choice';
		const runs = choice ? await words(original.page) : [];
		// It may have been changed or removed while the words were read.
		const field = runs && fields.find((f) => f.id === original.id);
		if (!field || fields.length >= FIELD_LIMIT || !view) return;
		const used = new Set([...(present?.names ?? []), ...fields.map((f) => f.name)]);
		const others = choice ? answersTo(questionOf(field)) : [];
		const area = fitArea({ ...field, y: field.y + field.h + 10 }, view);
		const label = choice ? labelFor(runs, area, 'choice') : '';
		const copy: NewField = {
			...field,
			...area,
			id: `field-${++count}`,
			name: choice ? field.name : freeName(field.name, used, field.name),
			option: choice
				? freeName(label, new Set(others.map((f) => f.option)), String(others.length + 1))
				: ''
		};
		const at = fields.indexOf(field) + 1;
		change([...fields.slice(0, at), copy, ...fields.slice(at)]);
		selected = copy.id;
		status = phrase('Added “{name}” to page {page}.', { name: copy.name, page });
	}

	/** Changes something about a whole question, or about one field of any other kind. */
	const updateAll = (field: NewField, more: Partial<NewField>, what = '') => {
		const same = (f: NewField) =>
			f.id === field.id ||
			(field.kind === 'choice' && f.kind === 'choice' && questionOf(f) === questionOf(field));
		change(
			fields.map((f) => (same(f) ? { ...f, ...more } : f)),
			what && `${what} ${field.id}`
		);
	};

	/** Lets a button answer another question, or a new one. */
	async function assign(field: NewField, question: string) {
		const target = questions.get(question);
		const others = target ? answersTo(question) : [];
		const runs = target ? [] : await words(field.page);
		if (!runs || !fields.some((f) => f.id === field.id)) return;
		const used = new Set([...(present?.names ?? []), ...fields.map((f) => f.name)]);
		const name = target?.name ?? freeName(labelFor(runs, field, 'text'), used, tr('Choice'));
		update(field.id, {
			group: target ? questionOf(target) : `question-${++count}`,
			name,
			label: target?.label ?? '',
			required: target?.required ?? false,
			option: freeName(
				field.option,
				new Set(others.map((f) => f.option)),
				String(others.length + 1)
			)
		});
		status = phrase('This button now belongs to “{name}”.', { name });
	}

	/** Changes places with the field before or after it on the same page. */
	function reorder(field: NewField, by: -1 | 1) {
		const other = onPage[onPage.indexOf(field) + by];
		if (!other) return;
		change(fields.map((f) => (f === field ? other : f === other ? field : f)));
		status = phrase('“{name}” is now number {place} on this page.', {
			name: field.name,
			place: onPage.indexOf(field) + 1
		});
	}

	function sort() {
		const sorted = [...onPage].sort((a, b) =>
			Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 8 ? a.x - b.x : a.y - b.y
		);
		let i = 0;
		change(fields.map((f) => (f.page === page - 1 ? sorted[i++]! : f)));
		status = uiLabel('Sorted from top to bottom.');
	}

	// Drawing on the page, and dragging what is there.

	const clamp = (value: number, high: number) => Math.min(high, Math.max(0, value));
	let sheet = $state<HTMLElement>();
	function point(e: PointerEvent) {
		const box = sheet!.getBoundingClientRect();
		return {
			x: clamp(((e.clientX - box.left) / box.width) * view!.width, view!.width),
			y: clamp(((e.clientY - box.top) / box.height) * view!.height, view!.height)
		};
	}

	let start: { pointer: number; x: number; y: number } | undefined;
	function drawStart(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0 || job) return;
		start = { pointer: e.pointerId, ...point(e) };
		if (e.pointerType !== 'touch') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function drawMove(e: PointerEvent) {
		if (start?.pointer !== e.pointerId || e.pointerType === 'touch') return;
		const to = point(e);
		const [w, h] = [Math.abs(to.x - start.x), Math.abs(to.y - start.y)];
		draft =
			w > 6 && h > 6 ? { x: Math.min(start.x, to.x), y: Math.min(start.y, to.y), w, h } : undefined;
	}
	function drawEnd(e: PointerEvent) {
		if (start?.pointer !== e.pointerId) return;
		const at = point(e);
		const area = draft ?? areaAt(at.x, at.y);
		start = draft = undefined;
		cursor = at;
		void place(area);
	}
	const drawCancel = () => (start = draft = undefined);

	function paperKey(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			void place(areaAt(spot.x, spot.y));
			return;
		}
		const step = e.shiftKey ? 20 : 2;
		const by = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		}[e.key];
		if (!by || !view) return;
		e.preventDefault();
		cursor = { x: clamp(spot.x + by[0]!, view.width), y: clamp(spot.y + by[1]!, view.height) };
		status = phrase('{x} mm from the left, {y} mm from the top.', {
			x: Math.round(cursor.x * MM),
			y: Math.round(cursor.y * MM)
		});
	}

	let drag:
		| { pointer: number; id: string; size: boolean; from: { x: number; y: number }; area: Area }
		| undefined;
	function fieldDown(e: PointerEvent, field: NewField) {
		if (!e.isPrimary || e.button !== 0 || job) return;
		selected = field.id;
		const { x, y, w, h } = field;
		drag = {
			pointer: e.pointerId,
			id: field.id,
			size: (e.target as HTMLElement).dataset.grip !== undefined,
			from: point(e),
			area: { x, y, w, h }
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		lastChange = '';
	}
	function fieldMove(e: PointerEvent) {
		if (drag?.pointer !== e.pointerId || !view) return;
		const to = point(e);
		const [dx, dy] = [to.x - drag.from.x, to.y - drag.from.y];
		if (lastChange !== `drag ${drag.id}` && Math.hypot(dx, dy) < 2) return;
		const { area, size, id } = drag;
		update(
			id,
			fitArea(
				size
					? { ...area, w: area.w + dx, h: area.h + dy }
					: { ...area, x: area.x + dx, y: area.y + dy },
				view
			),
			'drag'
		);
	}
	const fieldUp = () => (drag = undefined);

	function fieldKey(e: KeyboardEvent, field: NewField) {
		if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			void remove(field.id);
			return;
		}
		const step = e.shiftKey ? 10 : 1;
		const by = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		}[e.key];
		if (!by || !view) return;
		e.preventDefault();
		selected = field.id;
		const { x, y, w, h } = field;
		const area = fitArea(
			e.altKey ? { x, y, w: w + by[0]!, h: h + by[1]! } : { x: x + by[0]!, y: y + by[1]!, w, h },
			view
		);
		update(field.id, area, 'nudge');
		status = e.altKey
			? phrase('{w} by {h} mm.', { w: Math.round(area.w * MM), h: Math.round(area.h * MM) })
			: phrase('{x} mm from the left, {y} mm from the top.', {
					x: Math.round(area.x * MM),
					y: Math.round(area.y * MM)
				});
	}

	const describe = (field: NewField) =>
		[
			`${onPage.indexOf(field) + 1}. ${kindName(field.kind)}: ${field.name || tr('no name yet')}`,
			field.kind === 'choice' ? field.option : '',
			field.required ? tr('required') : '',
			problems.has(field.id) ? tr('needs attention') : ''
		]
			.filter(Boolean)
			.join(', ');

	async function make() {
		if (!source) return;
		const [first] = fields.filter((f) => problems.has(f.id));
		if (first) {
			page = first.page + 1;
			selected = first.id;
			error = phrase('{count} field(s) need attention first.', { count: problems.size });
			return;
		}
		job = new AbortController();
		const { signal } = job;
		error = '';
		status = uiLabel('Making the form…');
		try {
			const ordered = source.doc.getPages().flatMap((_, i) => fields.filter((f) => f.page === i));
			const file = await makeForm(
				source,
				ordered,
				outline,
				renameFile(source.file.name, { suffix: 'form' }),
				signal
			);
			if (signal.aborted) return;
			output = file;
			status = uiLabel(
				'The form is ready. It was opened again to check that every field is there.'
			);
		} catch (e) {
			if (!signal.aborted) {
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	async function example() {
		const { sampleSignUp } = await import('@tiffin/tools/lib/pdf-samples');
		const bytes = (await sampleSignUp()) as Uint8Array<ArrayBuffer>;
		return {
			name: 'volunteer-sign-up.pdf',
			type: 'application/pdf',
			blob: new Blob([bytes], { type: 'application/pdf' })
		};
	}

	const mm = (value: number) => Math.round(value * MM * 10) / 10;
	function setArea(key: keyof Area, value: number) {
		if (!current || !view || !Number.isFinite(value)) return;
		update(current.id, fitArea({ ...current, [key]: value / MM }, view), key);
	}
</script>

<PdfIntake {takeFiles} bind:documents {example} onreset={reset}>
	{#if source}
		{#if present?.xfa}
			<p role="alert">
				{tr(
					'This PDF holds an XFA form, which new fields can’t join. Print it to a new PDF first, then add fields to that copy.'
				)}
			</p>
		{:else}
			{#if present?.count}<p class="muted">
					{tr('This PDF already has {count} field(s). They stay as they are.', {
						count: present.count
					})}
				</p>{/if}
			<div class="row">
				<label class="row">
					{tr('Page')}
					<select
						class="input"
						disabled={!!job}
						bind:value={page}
						onchange={() => {
							selected = cursor = undefined;
						}}
					>
						{#each source.doc.getPages() as _, i (i)}
							<option value={i + 1}>
								{tr('{index} of {value}', { index: i + 1, value: source.doc.getPageCount() })}
							</option>
						{/each}
					</select>
				</label>
				{#if output}
					<Button
						icon="pencil"
						onclick={() => {
							output = undefined;
							status = '';
						}}
					>
						{tr('Edit again')}
					</Button>
					<PrivateDownload file={output} label={tr('Download form')} focus />
				{:else}
					<Button icon="search" disabled={!!job} onclick={find}>
						{tr('Find empty boxes and lines')}
					</Button>
					<Button icon="undo-2" disabled={!past.length || !!job} onclick={undo}>
						{tr('Undo')}
					</Button>
				{/if}
			</div>
			{#if !output}
				<div class="row">
					<Segmented label={tr('Kind of field')} options={KINDS} bind:value={kind} />
					<Button icon="plus" disabled={!!job} onclick={addNext}>{tr('Add to page')}</Button>
				</div>
				<p class="muted" id="form-help">
					{tr(
						'Click the page to place a field, or drag to draw one. Keyboard: focus the page, move with the arrow keys (Shift for larger steps) and press Enter. On a field, arrows move it, Alt and arrows resize it and Delete removes it.'
					)}
				</p>
			{/if}
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<p class="status" role="status">{tr(status)}</p>
			<div class="desk" class:single={!!output}>
				<div class="mat">
					{#if output}
						<PdfSheet file={output} {page} alt={tr('The form, page {page}', { page })} />
					{:else if view}
						<PdfSheet file={source.file} {page} alt={tr('Page {page}', { page })}>
							{#snippet children(image: Blob)}
								<!-- Paper is white in both themes, and so are the colours that show up on it. -->
								<div class="sheet" data-theme="light" bind:this={sheet}>
									<button
										type="button"
										class="paper"
										aria-label={tr('Place a field on page {page}. Kind: {kind}', {
											page,
											kind: kindName(kind)
										})}
										aria-describedby="form-help"
										disabled={!!job}
										onpointerdown={drawStart}
										onpointermove={drawMove}
										onpointerup={drawEnd}
										onpointercancel={drawCancel}
										onkeydown={paperKey}
									>
										<img {@attach previewUrl(image)} alt="" draggable="false" />
									</button>
									<svg
										viewBox="0 0 {view.width} {view.height}"
										preserveAspectRatio="none"
										aria-hidden="true"
									>
										{#if draft}
											<rect
												class="ghost"
												x={draft.x}
												y={draft.y}
												width={draft.w}
												height={draft.h}
											/>
										{/if}
										<g class="cursor" transform="translate({spot.x} {spot.y})">
											<circle r="9" />
											<path d="M-12 0h24 M0 -12v24" />
										</g>
									</svg>
									{#each onPage as field, i (field.id)}
										<button
											type="button"
											class="field"
											class:round={field.kind === 'choice'}
											class:bad={problems.has(field.id)}
											aria-pressed={field.id === selected}
											aria-label={describe(field)}
											disabled={!!job}
											style:left="{(field.x / view.width) * 100}%"
											style:top="{(field.y / view.height) * 100}%"
											style:width="{(field.w / view.width) * 100}%"
											style:height="{(field.h / view.height) * 100}%"
											onpointerdown={(e) => fieldDown(e, field)}
											onpointermove={fieldMove}
											onpointerup={fieldUp}
											onpointercancel={fieldUp}
											onkeydown={(e) => fieldKey(e, field)}
											onclick={(e) => {
												selected = field.id;
												if (e.detail === 0) void tick().then(() => nameInput?.focus());
											}}
										>
											<span class="number">{i + 1}</span>
											{#if field.id === selected}<span class="grip" data-grip></span>{/if}
										</button>
									{/each}
								</div>
							{/snippet}
						</PdfSheet>
					{:else}
						<p role="alert">
							{tr('The visible page area or rotation is unavailable. Choose a different page.')}
						</p>
					{/if}
				</div>
				{#if !output}
					<div class="panel">
						{#if current}
							{@const field = current}
							{@const problem = problems.get(field.id)}
							<section class="details" aria-label={tr('Selected field')}>
								<h3>{kindName(field.kind)}</h3>
								<label>
									{field.kind === 'choice' ? tr('Question name') : tr('Name')}
									<input
										class="input"
										bind:this={nameInput}
										autocomplete="off"
										spellcheck="false"
										maxlength="100"
										aria-invalid={!!problem}
										aria-describedby={problem ? 'field-problem' : undefined}
										value={field.name}
										oninput={(e) => updateAll(field, { name: e.currentTarget.value }, 'name')}
									/>
								</label>
								{#if problem}<p id="field-problem" class="problem">{tr(problem)}</p>{/if}
								{#if field.kind === 'choice'}
									<label>
										{tr('This button stands for')}
										<input
											class="input"
											autocomplete="off"
											maxlength="100"
											value={field.option}
											oninput={(e) => update(field.id, { option: e.currentTarget.value }, 'option')}
										/>
									</label>
									{#if questions.size > 1 || answersTo(questionOf(field)).length > 1}
										<label>
											{tr('Part of the question')}
											<select
												class="input"
												value={questionOf(field)}
												onchange={(e) => assign(field, e.currentTarget.value)}
											>
												{#each questions as [id, { name }] (id)}
													<option value={id}>{name || tr('no name yet')}</option>
												{/each}
												{#if answersTo(questionOf(field)).length > 1}
													<option value="">{tr('A new question')}</option>
												{/if}
											</select>
										</label>
									{/if}
								{:else if field.kind === 'select'}
									<label>
										{tr('Answers, one on each line')}
										<textarea
											class="input"
											rows="4"
											value={field.options.join('\n')}
											oninput={(e) =>
												update(field.id, { options: e.currentTarget.value.split('\n') }, 'options')}
										></textarea>
									</label>
								{/if}
								<label class="check">
									<input
										type="checkbox"
										checked={field.required}
										onchange={(e) => updateAll(field, { required: e.currentTarget.checked })}
									/>
									{tr('Must be filled in')}
								</label>
								<details>
									<summary>{tr('Size, position and description')}</summary>
									<div class="numbers">
										{#each [['x', tr('Left (mm)')], ['y', tr('Top (mm)')], ['w', tr('Width (mm)')], ['h', tr('Height (mm)')]] as [key, label] (key)}
											<label>
												{label}
												<input
													class="input"
													type="number"
													step="1"
													min="0"
													value={mm(field[key as keyof Area])}
													onchange={(e) =>
														setArea(key as keyof Area, e.currentTarget.valueAsNumber)}
												/>
											</label>
										{/each}
									</div>
									{#if field.kind === 'text' || field.kind === 'multiline' || field.kind === 'select'}
										<label>
											{tr('Text size')}
											<select
												class="input"
												value={field.size}
												onchange={(e) => update(field.id, { size: Number(e.currentTarget.value) })}
											>
												<option value={0}>{tr('Automatic')}</option>
												{#each SIZES as size (size)}<option value={size}>
														{tr('{size} pt', { size })}
													</option>{/each}
											</select>
										</label>
									{/if}
									<label>
										{tr('Description for screen readers')}
										<input
											class="input"
											autocomplete="off"
											maxlength="200"
											placeholder={field.name}
											value={field.label}
											oninput={(e) => update(field.id, { label: e.currentTarget.value }, 'label')}
										/>
									</label>
								</details>
								<div class="row">
									<Button size="sm" icon="copy" onclick={() => duplicate(field)}>
										{field.kind === 'choice' ? tr('Add another answer') : tr('Duplicate')}
									</Button>
									<Button size="sm" icon="trash" onclick={() => remove(field.id)}>
										{tr('Delete')}
									</Button>
								</div>
							</section>
						{/if}
						<section aria-label={tr('Fields on this page')}>
							<div class="row between">
								<h3>{tr('Fields on this page')}</h3>
								{#if onPage.length > 1}<Button size="sm" variant="ghost" onclick={sort}>
										{tr('Sort by position')}
									</Button>{/if}
							</div>
							{#if onPage.length}
								<p class="muted small">{tr('The Tab key follows this order.')}</p>
								<ol>
									{#each onPage as field, i (field.id)}
										<li class:active={field.id === selected}>
											<button
												type="button"
												class="pick"
												aria-current={field.id === selected}
												onclick={() => (selected = field.id)}
											>
												{#if problems.has(field.id)}<Icon
														name="triangle-exclamation-point"
														size={16}
													/>{/if}
												<span>
													<bdi>{field.name || tr('no name yet')}</bdi>
													<small>
														{field.kind === 'choice' ? field.option : kindName(field.kind)}
													</small>
												</span>
											</button>
											<Button
												size="sm"
												variant="ghost"
												icon="arrow-up"
												disabled={!i}
												aria-label={tr('Move {name} up', { name: field.name })}
												onclick={() => reorder(field, -1)}
											/>
											<Button
												size="sm"
												variant="ghost"
												icon="arrow-down"
												disabled={i === onPage.length - 1}
												aria-label={tr('Move {name} down', { name: field.name })}
												onclick={() => reorder(field, 1)}
											/>
										</li>
									{/each}
								</ol>
							{:else}<p class="muted">{tr('None yet.')}</p>{/if}
						</section>
						<label class="check">
							<input type="checkbox" bind:checked={outline} />
							{tr('Draw a thin line around the fields')}
						</label>
						<Button variant="primary" disabled={!fields.length || !!job || !!naming} onclick={make}>
							{tr('Make the form ({count})', { count: fields.length })}
						</Button>
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</PdfIntake>

<style>
	.desk {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	@media (min-width: 900px) {
		.desk:not(.single) {
			grid-template-columns: minmax(0, 1fr) 300px;
		}
	}
	.mat {
		width: min(100%, 720px);
		margin-inline: auto;
		background: var(--tile);
		padding: clamp(4px, 2vw, 16px);
		border-radius: var(--r-tile);
	}
	.sheet {
		position: relative;
		direction: ltr;
		container: sheet / inline-size;
	}
	.paper {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: white;
		cursor: crosshair;
		user-select: none;
		touch-action: pan-x pan-y pinch-zoom;
	}
	.paper img {
		display: block;
		width: 100%;
		pointer-events: none;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.cursor {
		display: none;
	}
	.paper:focus-visible + svg .cursor {
		display: block;
	}
	.cursor circle {
		fill: none;
		stroke: white;
		stroke-width: 4;
	}
	.cursor path {
		stroke: var(--text);
		stroke-width: 2;
	}
	.ghost {
		fill: color-mix(in srgb, var(--focus) 20%, transparent);
		stroke: var(--focus);
	}
	.field {
		position: absolute;
		padding: 0;
		border: 1.5px solid var(--focus);
		border-radius: 2px;
		background: color-mix(in srgb, var(--focus) 16%, transparent);
		cursor: move;
		touch-action: none;
		container-type: size;
	}
	.field.round {
		border-radius: 50%;
	}
	.field.bad {
		border-color: var(--danger);
		background: color-mix(in srgb, var(--danger) 16%, transparent);
	}
	.field[aria-pressed='true'] {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
		z-index: 1;
	}
	.field:focus-visible {
		outline: 3px solid var(--text);
		outline-offset: 2px;
	}
	/* Small fields still need a target that fingers can hit. */
	.field::before {
		content: '';
		position: absolute;
		inset: 50%;
		translate: -50% -50%;
		width: max(100%, 24px);
		height: max(100%, 24px);
	}
	.number {
		position: absolute;
		inset-block-end: 100%;
		left: 0;
		padding: 0 4px;
		border-radius: 3px 3px 0 0;
		background: var(--focus);
		color: white;
		font-size: 11px;
		line-height: 1.3;
	}
	/* Inside the field when it fits, so that it doesn't cover the label printed above. */
	@container (width >= 40px) and (height >= 20px) {
		.number {
			inset-block: 0 auto;
			border-radius: 0 0 3px 0;
		}
	}
	@container sheet (width < 480px) {
		.field:not([aria-pressed='true']) .number {
			display: none;
		}
	}
	.grip {
		position: absolute;
		right: -10px;
		bottom: -10px;
		width: 20px;
		height: 20px;
		border: 2px solid white;
		border-radius: 50%;
		background: var(--focus);
		cursor: nwse-resize;
	}
	.panel,
	.panel section,
	details {
		display: grid;
		gap: var(--s-3);
		align-content: start;
	}
	.details {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	details {
		gap: var(--s-2);
	}
	summary {
		cursor: pointer;
		min-height: 24px;
	}
	h3 {
		font-size: var(--fs-16);
	}
	.details label:not(.check) {
		display: grid;
		gap: var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.details .input {
		font-weight: 400;
	}
	.numbers {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--s-2);
		margin-block-start: var(--s-2);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 24px;
	}
	.check input {
		width: 20px;
		height: 20px;
		flex: none;
	}
	.problem {
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.between {
		justify-content: space-between;
	}
	.small {
		font-size: var(--fs-12);
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 2px;
		display: grid;
		gap: 4px;
		max-height: 22rem;
		overflow: auto;
	}
	li {
		display: flex;
		align-items: center;
		border-radius: var(--r-input);
	}
	li.active {
		background: var(--tile);
	}
	.pick {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		padding: 4px 8px;
		border: 0;
		background: none;
		color: inherit;
		text-align: start;
		cursor: pointer;
	}
	.pick span {
		display: grid;
		min-width: 0;
	}
	.pick small {
		color: var(--muted);
	}
	.pick :global(svg) {
		color: var(--danger);
		flex: none;
	}
	.status {
		min-height: 1.5em;
	}
</style>
