<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { phrase, type TFile, type UiMessage } from '@tiffin/core';
	import { defang } from '@tiffin/tools/security/defang';
	import type { CheckedLink, Sign } from '@tiffin/tools/security/link-check';
	import type { PaymentRequest } from '@tiffin/tools/security/payment-link';
	import { loadAhead } from '#lib/ahead.js';
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { isLoadFailure, loadError } from '#lib/offline.js';
	import { assetUrl, link as page } from '#lib/paths.js';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import PrivacyPanel from '../PrivacyPanel.svelte';

	const SAMPLE = `Dear SBI customer, your account will be blocked today. Update your KYC now: http://sbi.co.in.login-check.example/kyc
To get your refund of Rs 4,999 open upi://pay?pa=refund.desk@example&pn=KYC%20Refund&am=4999&cu=INR&mc=0000`;
	/** Where people in India report fraud, as the Department of Telecommunications and the Home Ministry say. */
	const HELP = [
		['1930', 'tel:1930'],
		['cybercrime.gov.in', 'https://cybercrime.gov.in/'],
		['sancharsaathi.gov.in', 'https://sancharsaathi.gov.in/sfc/']
	];
	/** What's checked with every letter. Longer texts wait until nobody types. */
	const SHORT = 5000;
	/** What shows of an address. Tracking can make one thousands of characters long. */
	const SHOWN = 300;

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let box: HTMLTextAreaElement | undefined = $state();
	let text = $state('');
	/** The text that the results are about. */
	let message = $state('');
	let checker = $state.raw<typeof import('@tiffin/tools/security/link-check')>();
	let failed = $state<UiMessage | null>(null);
	/** The picture that no code was found in, or that couldn't be read. */
	let unread = $state<UiMessage>('');
	let isScreenshot = $state(false);
	let scanning = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let current = 0;

	const scripts = $derived(new Intl.DisplayNames(language.current, { type: 'script' }));
	const links = $derived(
		message.trim() && checker
			? checker.checkMessage(message, (code) => scripts.of(code) ?? code)
			: []
	);

	const load = () => import('@tiffin/tools/security/link-check');
	async function open() {
		try {
			checker ??= await load();
		} catch (e) {
			failed = loadError(e);
		}
	}
	function edit(value: string) {
		current++;
		text = value;
		unread = '';
		isScreenshot = scanning = false;
		clearTimeout(timer);
		if (value.length > SHORT) timer = setTimeout(() => (message = value), 250);
		else message = value;
		if (value.trim()) void open();
	}
	function clear() {
		edit('');
		failed = null;
		box?.focus();
	}
	onMount(() => {
		const files = takeFiles();
		if (files.length) void scan(files.map((f) => new File([f.blob], f.name, { type: f.type })));
		return loadAhead(load);
	});
	onDestroy(() => edit(''));

	/** Codes in pictures become text in the box, like any other message. */
	async function scan(files: File[]) {
		edit('');
		scanning = true;
		const id = current;
		const values: string[] = [];
		let problem: UiMessage = '';
		try {
			const { scanImage } = await import('@tiffin/tools/lib/qr');
			for (const file of files) {
				try {
					const bitmap = await createImageBitmap(file);
					const codes = await scanImage(bitmap, assetUrl);
					bitmap.close();
					// A browser leaves line breaks in a link out, while here they'd end it.
					const inOneLine = (link: string) => link.replace(/[\t\n\r]+(?!https?:)/gi, '');
					values.push(...codes.map(({ value }) => value.replace(/^https?:[^ ]+$/i, inOneLine)));
					if (!codes.length) {
						isScreenshot = true;
						problem = phrase(
							'No QR code or barcode found in “{name}”. Try a sharper, closer photo.',
							{ name: file.name }
						);
					}
				} catch (e) {
					if (isLoadFailure(String(e))) throw e;
					problem = phrase("Couldn't read “{name}” as an image.", { name: file.name });
				}
				if (id !== current) return;
			}
		} catch (e) {
			if (id === current) problem = loadError(e);
		}
		const wasScreenshot = isScreenshot;
		if (values.length) edit(values.join('\n'));
		unread = problem;
		isScreenshot = wasScreenshot;
		scanning = false;
	}

	/** In a mail, the words of a link can name another address than the one it opens. Plain text would lose that. */
	async function paste(event: ClipboardEvent) {
		const data = event.clipboardData;
		if (!data || !box) return;
		const html = data.getData('text/html');
		if (/<a\s[^>]*href/i.test(html)) {
			event.preventDefault();
			const { selectionStart, selectionEnd } = box;
			const plain = data.getData('text/plain');
			const pasted = await load().then(
				({ textWithLinks }) => textWithLinks(html),
				() => plain
			);
			box.setRangeText(pasted, selectionStart, selectionEnd, 'end');
			edit(box.value);
		} else if (data.files.length && !data.getData('text/plain')) {
			event.preventDefault();
			void scan([...data.files]);
		}
	}

	const money = ({ amount, currency }: PaymentRequest) =>
		new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : language.intl, {
			...(currency ? { style: 'currency', currency } : {}),
			currencyDisplay: 'narrowSymbol',
			trailingZeroDisplay: 'stripIfInteger'
		}).format(amount);
	const date = (iso: string) =>
		new Intl.DateTimeFormat(language.intl, {
			dateStyle: 'long',
			timeZone: 'UTC'
		}).format(new Date(iso));
	function asksFor(payment: PaymentRequest): string {
		const name = payment.name || payment.to || '?';
		const amount = payment.amount ? money(payment) : payment.asks;
		if (payment.isRepeating)
			return amount
				? tr(
						'This asks for permission to take up to {amount} again and again. It goes to {name}.',
						{
							amount,
							name
						}
					)
				: tr('This asks for permission to take money again and again. It goes to {name}.', {
						name
					});
		return amount
			? tr('This asks you to pay {amount} to {name}.', { amount, name })
			: tr('This asks you to pay {name}. You type the amount yourself.', { name });
	}
	const details = (payment: PaymentRequest): [label: string, value: string][] =>
		(
			[
				[tr('UPI ID to pay'), payment.to],
				[tr('Payment note'), payment.note],
				[tr('Ends on'), payment.until && date(payment.until)]
			] as [string, string][]
		).filter(([, value]) => value);

	const short = (address: string) =>
		address.length > SHOWN ? `${address.slice(0, SHOWN)}…` : address;
	const warnings = (link: CheckedLink) => link.signs.filter((sign) => sign.isWarning);
	const notes = (link: CheckedLink) => link.signs.filter((sign) => !sign.isWarning);
	const nothing = () => tr('No warning signs found. That doesn’t prove it’s safe.');
	const report = () =>
		defang(
			links
				.map((link) =>
					[
						short(link.written),
						link.payment
							? asksFor(link.payment)
							: link.kind === 'site' && `${tr('Goes to')}: ${link.domain}`,
						...link.signs.map((sign) => `- ${tr(sign.title)}\n  ${tr(sign.text)}`),
						!link.payment && !warnings(link).length && nothing()
					]
						.filter(Boolean)
						.join('\n')
				)
				.join('\n\n')
		);
</script>

{#snippet list(signs: Sign[])}
	<ul>
		{#each signs as sign, i (i)}
			<li><strong>{tr(sign.title)}</strong><span>{tr(sign.text)}</span></li>
		{/each}
	</ul>
{/snippet}

<PrivacyPanel
	label={tr('Phishing link checker')}
	onclear={text || unread || failed ? clear : undefined}
>
	<div>
		<label class="task-field">
			{tr('Link or message')}
			<textarea
				bind:this={box}
				class="input"
				dir="auto"
				rows="4"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				translate="no"
				placeholder={tr('Paste a link, an SMS, a chat message or a mail')}
				aria-describedby="link-check-hint"
				value={text}
				oninput={(e) => edit(e.currentTarget.value)}
				onpaste={paste}></textarea>
		</label>
		<p class="hint" id="link-check-hint">{tr('The link is only read, never opened.')}</p>
	</div>
	<DropZone
		variant={text ? 'more' : 'compact'}
		title={tr('Or add a picture with a QR code')}
		accept={['image/*']}
		paste
		onfiles={scan}
		onsample={text ? undefined : () => edit(SAMPLE)}
		next={() => box}
	/>
	{#if !text}<div class="camera"><CameraButton onfiles={scan} /></div>{/if}
	{#if scanning}<p role="status">{tr('Reading file…')}</p>{/if}
	{#if unread}
		<div role="alert">
			<p>{tr(unread)}</p>
			{#if isScreenshot}
				<p>
					{tr('Is it a screenshot of a message? Take the text out of it first:')}
					<a href={page('/tools/image-to-text-ocr')}>{tr('Image to text (OCR)')}</a>
				</p>
			{/if}
		</div>
	{/if}
	<LoadFailed bind:error={failed} onretry={open} />

	{#if message.trim() && checker}
		<p role="status" class:visually-hidden={links.length === 1}>
			{links.length
				? tr('Links found: {count}', { count: links.length })
				: tr('No link found in this text.')}
		</p>
		{#each links as link (link.written)}
			{@const signs = warnings(link)}
			{@const more = notes(link)}
			<article>
				{#if link.payment}
					<h2><bdi>{asksFor(link.payment)}</bdi></h2>
					<dl class="readings">
						{#each details(link.payment) as [label, value] (label)}
							<div>
								<dt>{label}</dt>
								<dd><bdi>{value}</bdi></dd>
							</div>
						{/each}
					</dl>
					<ul>
						<li>
							{tr('To receive money, nobody has to scan a code, approve a request or enter a PIN.')}
						</li>
						<li>
							{tr(
								'Anyone can write any name in a code. Before you pay, check the payee name your payment app shows.'
							)}
						</li>
						{#if link.payment.isPerson}
							<li>{tr('The code says that a person gets the money, not a business.')}</li>
						{/if}
					</ul>
				{:else}
					{#if link.kind === 'site'}
						<div>
							<p class="label">{tr('Goes to')}</p>
							<h2 class="domain" translate="no"><bdi dir="ltr">{link.domain}</bdi></h2>
						</div>
						<p class="address" translate="no">
							<bdi dir="ltr">{link.before}<mark>{link.domain}</mark>{short(link.after)}</bdi>
						</p>
						{#if link.ascii}
							<p class="address" translate="no"><bdi dir="ltr">{`Punycode: ${link.ascii}`}</bdi></p>
						{/if}
						{#if link.through.length}
							<p class="label">
								{tr('On the way, it passes {sites}.', { sites: link.through.join(', ') })}
							</p>
						{/if}
					{:else}
						<p class="address" translate="no"><bdi dir="ltr">{short(link.written)}</bdi></p>
					{/if}
					{#if signs.length}
						<div class="signs">
							<h3>
								<Icon name="triangle-exclamation-point" size={18} />
								{tr('Warning signs: {count}', { count: signs.length })}
							</h3>
							{@render list(signs)}
						</div>
					{:else if link.kind === 'site'}
						<p class="none"><Icon name="info" size={18} /> {nothing()}</p>
					{/if}
					{#if more.length}
						<div class="signs">
							<h3>{tr('Worth knowing')}</h3>
							{@render list(more)}
						</div>
					{/if}
					{#if link.others.length}
						<p class="label">
							{tr('More links to the same site: {count}', { count: link.others.length })}
						</p>
					{/if}
				{/if}
			</article>
		{/each}
		{#if links.length}
			<section class="advice" aria-labelledby="link-check-advice">
				<h2 id="link-check-advice">{tr('What to do now')}</h2>
				<ul>
					<li>
						{tr('Don’t sign in or pay through a link. Open the app, or type the address yourself.')}
					</li>
					<li>
						{tr('Typed a password there already? Change it now, and wherever else you use it.')}
					</li>
					<li>
						{tr(
							'Lost money? In India, call 1930 at once and report it at cybercrime.gov.in. Elsewhere, call your bank.'
						)}
					</li>
					<li>{tr('In India, you can report the message itself at sancharsaathi.gov.in.')}</li>
				</ul>
				<p class="places">
					{#each HELP as [name, url] (url)}
						<a href={url} target="_blank" rel="noopener noreferrer">{name}</a>
					{/each}
				</p>
			</section>
			<div class="task-actions">
				{#key links}<CopyButton
						text={() => plain(report())}
						label={tr('Copy result')}
						size="md"
					/>{/key}
			</div>
			<p class="label">
				{tr('Real addresses of well-known names checked on {date}.', {
					date: date(checker.CHECKED)
				})}
			</p>
		{/if}
	{/if}
</PrivacyPanel>

<style>
	.hint,
	.label,
	.address {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.hint {
		margin-block-start: var(--s-2);
	}
	/* Only what people hold in front of a code has a camera worth asking for. */
	.camera {
		display: none;
	}
	@media (hover: none) and (pointer: coarse) {
		.camera {
			display: grid;
		}
	}
	article,
	.signs,
	.advice {
		display: grid;
		gap: var(--s-3);
	}
	article {
		padding: var(--s-4);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
	}
	.signs {
		gap: var(--s-2);
	}
	.signs strong {
		display: block;
	}
	article h2.domain {
		font-size: clamp(1.5rem, 6vw, var(--fs-32));
		line-height: 1.2;
		letter-spacing: -0.01em;
	}
	.address {
		font-family: var(--font-mono);
	}
	mark {
		background: none;
		color: var(--text);
		font-weight: 700;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-16);
	}
	h3 :global(svg),
	.none :global(svg) {
		flex: none;
	}
	h3 :global(svg) {
		color: var(--warning);
	}
	.none {
		display: flex;
		gap: var(--s-2);
		font-weight: 600;
	}
	.none :global(svg) {
		margin-block-start: 3px;
		color: var(--muted);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-inline-start: 1.2em;
	}
	.places {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-4);
	}
	.places a {
		padding-block: 4px;
	}
</style>
