<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		baseName,
		extOf,
		formatBytes,
		phrase,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import { defanged } from '@tiffin/tools/security/addresses';
	import { readable } from '@tiffin/tools/security/macros/code';
	import type { Link } from '@tiffin/tools/security/macros/links';
	import type { Place } from '@tiffin/tools/security/macros/meaning';
	import { portableName } from '@tiffin/tools/lib/names';
	import { makeFile } from '@tiffin/tools/lib/util';
	import type { OpenedOffice } from '#lib/engine/jobs/macros.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { focusOn } from '../data/focus';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';
	import MacroCode from './MacroCode.svelte';
	import Places from './Places.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	/** Endings that a browser may not know. */
	const ENDINGS =
		'.xlsm .xlsb .xlam .xltm .xls .xlt .xla .docm .dotm .doc .dot .pptm .ppsm .potm .ppam .ppt .pps .pot'.split(
			' '
		);
	const PROGRAMS = { word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint' };
	const LINKS: [ids: Link['id'][], title: string][] = [
		[['template'], uiLabel('Template')],
		[['dde'], 'DDE'],
		[['program'], uiLabel('Programs that it starts')],
		[
			['object', 'picture'],
			uiLabel('From another computer, whose owner can see that you opened the file')
		],
		[['book'], uiLabel('Links to other files')],
		[['file'], uiLabel('Files in it')]
	];
	const FEW = 3;
	const MANY = 100;

	const worker = new StudioWorker('macros');
	const downloads = studioDownloads();
	const opening = new Task();
	const saving = new Task();
	let source = $state.raw<TFile | null>(null);
	let office = $state.raw<OpenedOffice | null>(null);
	let locked = $state.raw<{ file: TFile; wrong: boolean } | null>(null);
	let password = $state('');
	let sha256 = $state('');
	let refused = $state<UiMessage>('');
	let saved = $state.raw<{ name: string; left: string[]; signed: boolean } | null>(null);
	let spot = $state.raw<Place | null>(null);
	/** What was clicked to see that line. */
	let from = $state.raw<HTMLElement | null>(null);

	const CAUTION = uiLabel(
		'That doesn’t prove it’s safe. Macros can hide what they do, or fetch it later.'
	);

	/** An ordinary workbook has modules with nothing in them. */
	const has = $derived(
		!!office &&
			(office.modules.some(({ code }) => code.trim()) ||
				office.starts.length > 0 ||
				office.copies.length > 0)
	);
	/** Something in it can't be read, or says something else than what Office runs. */
	const isUnsure = $derived(
		!!office?.signs.some(({ id }) => id === 'unseen' || id === 'differs' || id === 'lost')
	);
	const UNSURE = uiLabel('Not everything in it could be checked');
	const names = $derived(
		office?.modules.map(({ name, kind, inside }, i, all) => {
			const own = readable(`${name || i + 1}${inside ? ` (${inside})` : ''}`);
			// A form has code, and texts on its buttons.
			const twice = kind === 'texts' && all.some((other, n) => n !== i && other.name === name);
			return twice ? tr('{name} (texts)', { name: own }) : own;
		}) ?? []
	);
	const answer = $derived(
		office?.starts.length
			? uiLabel('It has macros that run by themselves')
			: isUnsure
				? UNSURE
				: has
					? uiLabel('It has macros. They only run when somebody starts them.')
					: uiLabel('No macros found')
	);
	const facts = $derived(
		office && source
			? ([
					[uiLabel('Format'), `${PROGRAMS[office.program]} (.${extOf(source.name)})`],
					[uiLabel('Size'), formatBytes(source.blob.size)],
					[uiLabel('Modules'), has && office.modules.length ? String(office.modules.length) : '']
				].filter(([, value]) => value) as [string, string][])
			: []
	);

	onMount(() => () => worker.close());

	function reset() {
		worker.close();
		downloads.reset();
		opening.clear();
		saving.clear();
		source = office = locked = saved = spot = from = null;
		password = sha256 = refused = '';
	}

	function close() {
		reset();
		void focusOn('macro-file');
	}

	async function read(file: TFile, key?: string) {
		reset();
		await opening.run(phrase('Opening {name}…', { name: file.name }), async (progress) => {
			const opened = await worker.run('open', { file, password: key }, { keep: 'office' });
			if ('asks' in opened) {
				locked = { file, wrong: opened.wrong };
				void focusOn('macro-password');
				return;
			}
			source = file;
			office = opened;
			sha256 = await worker.run('hash', { file }, { progress });
		});
	}

	async function sample() {
		const blob = await worker.run('sample', undefined);
		await read({ name: 'price-list.xlsm', type: blob.type, blob });
	}

	async function saveClean() {
		const file = source;
		if (!file) return;
		saved = null;
		await saving.run(uiLabel('Saving…'), async () => {
			const { blob, ...rest } = await worker.run('clean', { name: file.name });
			downloads.save({ name: rest.name, type: blob.type, blob });
			saved = rest;
		});
	}

	async function saveCode() {
		const file = source;
		if (!file) return;
		await saving.run(uiLabel('Saving…'), async () =>
			downloads.save(await worker.run('code', { title: baseName(file.name) }))
		);
	}

	const text = ({ text: own }: Link) => readable(/^[a-z\d]+:\/\//i.test(own) ? defanged(own) : own);
	const visible = (own: string) => readable(defanged(own));
	function jump(place: Place, button: HTMLElement) {
		spot = { ...place };
		from = button;
	}
	function back() {
		from?.focus({ preventScroll: true });
		from?.scrollIntoView({ block: 'center' });
		from = null;
	}

	function save(kind: 'txt' | 'json') {
		if (!office || !source) return;
		const { modules, starts, can, hidden, hosts, signs, links, ...rest } = office;
		const name = `${portableName(baseName(source.name))}-report.${kind}`;
		const at = ({ module, line, code }: Place) => ({ module: names[module], line, code });
		if (kind === 'json') {
			const report = {
				file: source.name,
				size: source.blob.size,
				sha256,
				...rest,
				signs: signs.map(({ id }) => id),
				runsByItself: starts.map((start) => ({
					when: start.id,
					names: start.names.map(({ name: own, place }) => ({
						name: own,
						...(place && at(place))
					})),
					can: start.can
				})),
				can: can.map(({ id, places }) => ({ id, places: places.map(at) })),
				links,
				hiddenTexts: hidden.map((own) => ({ ...at(own), text: own.text })),
				addresses: hosts.flatMap(({ addresses }) => addresses.map(defanged)),
				modules: modules.map(({ code, ...own }) => ({ ...own, code }))
			};
			downloads.save(makeFile(name, 'application/json', JSON.stringify(report, null, 2)));
			return;
		}
		const section = (title: string, lines: string[]) =>
			lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [];
		const place = (own: Place) =>
			`${tr('{name}, line {line}', { name: names[own.module] ?? '', line: own.line })}: ${own.code}`;
		const lines = [
			source.name,
			tr(answer),
			...facts.map(([label, value]) => `${tr(label)}: ${value}`),
			`SHA-256: ${sha256}`,
			...section(
				tr('Signs of a harmful file'),
				signs.length
					? signs.map((sign) => tr(sign.text))
					: [`${tr('No warning signs found.')} ${tr(CAUTION)}`]
			),
			...(office.unread.length
				? ['', tr('These parts can’t be read: {names}', { names: office.unread.join(', ') })]
				: []),
			...section(
				tr('When its macros run by themselves'),
				starts.map(
					({ text: when, names: own, can: then }) =>
						`${tr(when)}: ${own.map((one) => one.name).join(', ')}${then.length ? ` → ${then.map((one) => tr(one)).join('; ')}` : ''}`
				)
			),
			...can.flatMap(({ text: title, places }) => section(tr(title), places.map(place))),
			...LINKS.flatMap(([ids, title]) =>
				section(tr(title), links.filter(({ id }) => ids.includes(id)).map(text))
			),
			...section(
				tr('Texts in pieces, put together'),
				hidden.map((own) => `${visible(own.text)} (${place(own)})`)
			)
		].map(plain);
		const code = modules.flatMap((own, i) => ['', `===== ${names[i]} =====`, own.code]);
		downloads.save(makeFile(name, 'text/plain', `${[...lines, ...code].join('\n')}\n`));
	}
</script>

<svelte:window onpagehide={reset} />

<DataDesk single={!office}>
	<section id="macro-file" class="card pane" aria-label={tr('Office file')} tabindex="-1">
		<PrivateFile
			{takeFiles}
			variant={office ? 'compact' : 'hero'}
			title={office ? tr('Check another file') : tr('Add a Word, Excel or PowerPoint file')}
			hint={tr('Nothing is saved or remembered')}
			accept={[...ENDINGS, ...accept]}
			onfile={(file: TFile) => void read(file)}
			onreject={(reason: string) => (refused = reason)}
			onsample={office ? undefined : () => void sample()}
		/>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />

		{#if locked}
			{@const { file, wrong } = locked}
			<form
				class="unlock"
				onsubmit={(event) => {
					event.preventDefault();
					void read(file, password);
				}}
			>
				<p>
					{tr('“{name}” is locked with a password.', { name: file.name })}
					{tr(
						'Be careful if the password came in the same mail: harmful files are locked so that virus scanners can’t look inside.'
					)}
				</p>
				<label>
					{tr('Password')}
					<input
						id="macro-password"
						class="input"
						type="password"
						autocomplete="off"
						aria-invalid={wrong}
						aria-describedby={wrong ? 'macro-wrong' : undefined}
						bind:value={password}
					/>
				</label>
				{#if wrong}
					<p id="macro-wrong" role="alert">
						{tr("That password didn't work — check it and try again.")}
					</p>
				{/if}
				<div class="actions">
					<Button type="submit" variant="primary" disabled={!password || opening.busy}>
						{tr('Open')}
					</Button>
				</div>
			</form>
		{/if}

		{#if office && source}
			<div class="who">
				<h2><bdi>{source.name}</bdi></h2>
				<p><strong>{tr(answer)}</strong></p>
			</div>
			<dl class="facts">
				{#each facts as [label, value] (label)}
					<div>
						<dt>{tr(label)}</dt>
						<dd><bdi>{value}</bdi></dd>
					</div>
				{/each}
			</dl>
			{#if office.locked}
				<p class="hint">
					{tr('Its author locked this code. That only hides it in Office: it isn’t encrypted.')}
				</p>
			{/if}
			{#if office.sealed}
				<p class="hint">
					{office.program === 'excel'
						? tr(
								'Its contents are locked with a password, so old Excel 4 macros in it can’t be seen here.'
							)
						: tr('Its contents are locked with a password, so only its macros can be seen.')}
				</p>
			{/if}
			{#if office.unread.length}
				<p class="hint">
					{tr('These parts can’t be read: {names}', {
						names: office.unread.slice(0, 5).join(', ') + (office.unread.length > 5 ? ' …' : '')
					})}
				</p>
			{/if}
			<div class="actions">
				{#if office.cleanable}
					<Button variant="primary" icon="download" disabled={saving.busy} onclick={saveClean}>
						{tr('Save a copy without macros')}
					</Button>
				{/if}
				{#if has && office.modules.length}
					<Button icon="file-code" disabled={saving.busy} onclick={saveCode}>
						{tr('Save the code')}
					</Button>
				{/if}
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
			{#if has && !office.newer}
				<p class="hint">
					{tr(
						'A copy without macros can only be made of newer files, such as .xlsm or .docm. This one has the format from before 2007.'
					)}
				</p>
			{/if}
			<TaskStatus task={saving} oncancel={() => worker.cancel()} />
			{#if saved}
				<div class="saved" role="status">
					<Icon name="circle-check" size={18} />
					<p>
						{tr('{name} has no macros any more. Everything else is as it was.', {
							name: saved.name
						})}
						{#if office.lockedWith === 'password'}
							{tr('Only its password is gone, so anybody can open it.')}
						{/if}
						{#if saved.signed}
							{tr('Its signature is gone, because it was for the file with macros.')}
						{/if}
						{#if saved.left.length}
							{tr('Files inside it still have macros: {names}', { names: saved.left.join(', ') })}
						{/if}
					</p>
				</div>
			{/if}
		{/if}
	</section>

	{#if office}
		<div class="findings">
			<section class="card pane" aria-labelledby="macro-signs">
				<h2 id="macro-signs">
					{tr('Signs of a harmful file')}
					{#if office.signs.length}<span class="count">{office.signs.length}</span>{/if}
				</h2>
				{#if office.signs.length}
					<ul class="signs">
						{#each office.signs as sign (sign.id)}
							<li>
								<Icon name="triangle-exclamation-point" size={18} />
								<span>{tr(sign.text)}</span>
							</li>
						{/each}
					</ul>
					<p class="hint">
						{tr(
							'Useful files can have some of these, too. Ask yourself whether this one needs them: a price list, an invoice or an application doesn’t.'
						)}
					</p>
				{:else}
					<p>
						<strong>{tr('No warning signs found.')}</strong>
						{tr(CAUTION)}
					</p>
				{/if}
				{#each office.copies as { module, texts }, n (n)}
					{#if texts.length}
						<div>
							<h3>{tr('Only in the compiled copy of {name}', { name: readable(module) })}</h3>
							<ul class="names mono" dir="ltr">
								{#each texts as own, i (i)}<li>{visible(own)}</li>{/each}
							</ul>
						</div>
					{/if}
				{/each}

				<h3>{tr('What to do now')}</h3>
				<ul class="todo">
					{#if has}
						<li>
							{tr(
								'Don’t click “Enable content” unless you know what the macros are for. Office asks before it runs any.'
							)}
						</li>
					{/if}
					{#if office.links.some(({ id }) => id !== 'file' && id !== 'program')}
						<li>{tr('If Office asks whether to update links, choose No.')}</li>
					{/if}
					<li>
						{tr(
							'Ask the sender by phone. A mail can come from somebody else, even if you know the name.'
						)}
					</li>
					{#if office.cleanable}
						<li>{tr('To read it without its macros, save the copy.')}</li>
					{/if}
					{#if office.signs.length}
						<li>
							{tr(
								'If you’ve already opened it and agreed to something: disconnect the computer from the internet, and tell your IT department or somebody who can help.'
							)}
						</li>
					{/if}
					<li>
						{tr(
							'To see what virus scanners say, search for its SHA-256 on virustotal.com. That sends the number, and not the file.'
						)}
					</li>
				</ul>
				{#if sha256}
					<div class="hash">
						<span class="mono" dir="ltr">{sha256}</span>
						<CopyButton text={sha256} label={tr('Copy {label}', { label: 'SHA-256' })} />
					</div>
				{/if}
			</section>

			{#if has}
				<section class="card pane" aria-labelledby="macro-when">
					<h2 id="macro-when">{tr('When its macros run by themselves')}</h2>
					{#each office.starts as start (start.id)}
						<div class="block">
							<h3>{tr(start.text)}</h3>
							{#if start.can.length}
								<p class="hint">
									{tr('From there, they can:')}
									{start.can.map((one) => tr(one)).join(' · ')}
								</p>
							{/if}
							<Places
								{names}
								few={FEW}
								places={start.names.flatMap(({ place }) => (place ? [place] : []))}
								onpick={jump}
							/>
							{#each start.names.filter(({ place }) => !place) as { name }, i (i)}
								<p class="mono place" dir="ltr">{readable(name)}</p>
							{/each}
						</div>
					{:else}
						<p>
							{isUnsure
								? tr(UNSURE)
								: tr('Never. Somebody has to start them, for example with a button.')}
						</p>
					{/each}
				</section>

				<section class="card pane" aria-labelledby="macro-can">
					<h2 id="macro-can">{tr('What its macros can do')}</h2>
					{#each office.can as { id, text: title, places } (id)}
						<div class="block">
							<h3>{tr(title)}</h3>
							<Places {names} few={FEW} {places} onpick={jump} />
						</div>
					{:else}
						<p>{tr('Nothing was found that goes beyond this file.')}</p>
					{/each}
				</section>
			{/if}

			{#if office.links.length}
				<section class="card pane" aria-labelledby="macro-links">
					<h2 id="macro-links">{tr('What it does without macros')}</h2>
					{#each LINKS as [ids, title] (title)}
						{@const list = office.links.filter(({ id }) => ids.includes(id))}
						{#if list.length}
							<div class="block">
								<h3>{tr(title)}</h3>
								<ul class="names">
									{#each list.slice(0, MANY) as link, i (i)}
										<li>
											<bdi class="mono" dir="ltr">{text(link)}</bdi>
											{#if link.runs}<Chip tone="warning">{tr('Can run something')}</Chip>{/if}
										</li>
									{/each}
								</ul>
								{#if list.length > MANY}
									<p class="hint">{tr('There are more than this list can show.')}</p>
								{/if}
							</div>
						{/if}
					{/each}
				</section>
			{/if}

			{#if office.hidden.length}
				<section class="card pane" aria-labelledby="macro-texts">
					<h2 id="macro-texts">{tr('Texts in pieces, put together')}</h2>
					<p class="hint">
						{tr(
							'The code cuts these up, writes them backwards or encodes them. Addresses are written so that nobody opens them by accident.'
						)}
					</p>
					<ul class="texts">
						{#each office.hidden.slice(0, MANY) as own, i (i)}
							<li>
								<bdi class="mono" dir="ltr">{visible(own.text)}</bdi>
								<button type="button" onclick={(event) => jump(own, event.currentTarget)}>
									{tr('{name}, line {line}', { name: names[own.module] ?? '', line: own.line })}
								</button>
							</li>
						{/each}
					</ul>
					{#if office.hidden.length > MANY}
						<p class="hint">{tr('There are more than this list can show.')}</p>
					{/if}
				</section>
			{/if}

			{#if has && office.modules.length}
				<section class="card pane" aria-labelledby="macro-code">
					<h2 id="macro-code">{tr('Code')}</h2>
					<MacroCode modules={office.modules} {names} {spot} onback={from ? back : undefined} />
				</section>
			{/if}

			<section class="card pane" aria-labelledby="macro-report">
				<h2 id="macro-report">{tr('Save a report')}</h2>
				<div class="actions">
					<Button icon="download" disabled={!sha256} onclick={() => save('txt')}>
						{tr('Save as text')}
					</Button>
					<Button icon="download" disabled={!sha256} onclick={() => save('json')}>
						{tr('Save as JSON')}
					</Button>
				</div>
			</section>
		</div>
	{/if}
</DataDesk>

<style>
	.unlock,
	.findings {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	.unlock {
		gap: var(--s-3);
	}
	.who {
		display: grid;
		gap: var(--s-1);
	}
	.facts {
		display: grid;
	}
	.saved {
		display: flex;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.saved :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--muted);
	}
	h2 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.count {
		padding: 0 var(--s-2);
		border-radius: 999px;
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.signs li {
		display: flex;
		gap: var(--s-2);
	}
	.signs :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--warning);
	}
	.todo {
		padding-inline-start: 1.2em;
		list-style: disc;
	}
	.hash {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.hash span {
		flex: 1 1 16rem;
		font-size: var(--fs-12);
	}
	.block {
		display: grid;
		gap: var(--s-2);
		min-width: 0;
	}
	.block + .block {
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.place,
	.names,
	.texts {
		font-size: var(--fs-12);
	}
	.place {
		text-align: start;
	}
	.names li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		min-width: 0;
	}
	.texts {
		gap: 0;
	}
	.texts li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0 var(--s-3);
		border-top: 1px solid var(--line);
	}
	.texts li:first-child {
		border-top: 0;
	}
	.texts bdi {
		min-width: 0;
		padding-block: var(--s-2);
		white-space: pre-wrap;
	}
	.texts button {
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--muted);
		font: inherit;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.texts button:hover {
		color: var(--text);
	}
</style>
