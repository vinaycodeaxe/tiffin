<script lang="ts">
	import { tick } from 'svelte';
	import { fontPath } from '@tiffin/tools/lib/fonts';
	import { paperForLocale } from '@tiffin/tools/lib/paper';
	import {
		blankEntry,
		blankResume,
		blankSection,
		hasEntries,
		hasText,
		readResume,
		resumeDesigns,
		resumeHeadings,
		RESUME_LENGTH,
		RESUME_LIMITS,
		resumeTexts,
		sampleResume,
		sectionKinds,
		translateHeadings,
		type Resume,
		type SectionKind
	} from '@tiffin/tools/lib/resume';
	import { uiLabel, type ToolMeta } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import AddList from './AddList.svelte';
	import Desk from './Desk.svelte';
	import EntryFields from './EntryFields.svelte';
	import Part from './Part.svelte';
	import PhotoField from './PhotoField.svelte';
	import Removed from './Removed.svelte';
	import { headingsIn, layResume, resumeLanguages } from './resume-document.js';
	import ResumeThumb from './ResumeThumb.svelte';
	import { bothWeights, photoOpens, Sheets } from './sheets.svelte.js';
	import { Work } from './work.svelte.js';

	let { tool }: { tool: ToolMeta } = $props();
	const most = RESUME_LIMITS;
	const home = paperForLocale(navigator.language);
	/** Whether this person may want a resume in one of these languages. */
	const speaks = (tags: RegExp) =>
		[language.current, ...navigator.languages].some((tag) => tags.test(tag));

	const work = new Work<Resume>({
		kind: 'resume',
		blank: (like) => {
			const { design, colour, onePage } = like ?? blankResume();
			const id = like?.language ?? 'en';
			return { ...blankResume(like?.paper ?? home, id, headingsIn(id)), design, colour, onePage };
		},
		sample: sampleResume,
		read: readResume,
		speak: (resume, to) => {
			translateHeadings(resume.sections, headingsIn(resume.language), headingsIn(to));
			resume.language = to;
		},
		opens: photoOpens
	});
	const sheets = new Sheets<Resume>(layResume);
	const now = $derived(work.now);
	const languages = $derived(resumeLanguages(now.language));
	const length = $derived(resumeTexts(now).reduce((n, text) => n + text.length, 0));

	/** Which parts of the form are open. */
	let open = $state<Record<string, boolean>>({ contact: true });
	const HINTS: Partial<Record<SectionKind, string>> = {
		skills: uiLabel(
			'Put commas between them. To name a group, start its line like “Tools: Excel, Tally”.'
		),
		languages: uiLabel('One on each line, such as “Hindi – first language”.')
	};
	const headingOf = (kind: SectionKind) =>
		kind === 'own' ? tr('Other') : tr(resumeHeadings.en[kind]);
	const kinds = $derived(sectionKinds.map((kind) => ({ id: kind, name: headingOf(kind) })));

	async function focus(id: string) {
		await tick();
		document.getElementById(id)?.focus();
	}

	async function add(kind: SectionKind) {
		const heading = kind === 'own' ? '' : headingsIn(now.language)[kind];
		const section = blankSection(kind, heading);
		now.sections.push(section);
		open[section.id] = true;
		await focus(kind === 'own' ? `${section.id}-heading` : `${section.id}-0`);
	}

	async function restore() {
		const item = work.removed?.item as { id: string } | undefined;
		work.restore();
		if (item) await focus(item.id);
	}
</script>

{#snippet thumb(design: string, colour: string)}<ResumeThumb {design} {colour} />{/snippet}

{#snippet gap(list: unknown[], at: number)}
	{#if work.removed?.list === list && Math.min(work.removed.at, list.length) === at}
		<!-- Each is a new one, as it takes the focus. -->
		{#key work.removed}<Removed name={work.removed.name} onundo={restore} />{/key}
	{/if}
{/snippet}

<Desk
	{tool}
	{work}
	{sheets}
	designs={resumeDesigns}
	{languages}
	{thumb}
	onlanguage={(to: string) => work.speak(to)}
	next={{ tool: 'pdf.resume', why: tr('See the text that programs read in this PDF.') }}
	stock={{
		fonts: [
			...bothWeights('calibri', 'cambria'),
			fontPath('cambria', 'italic'),
			// Marathi has the letters of Hindi.
			...(speaks(/^(hi|mr)\b/) ? bothWeights('devanagari') : []),
			// Letters that the Classic design's own typeface lacks.
			...(speaks(/^(ru|el|vi)\b/) ? [...bothWeights('serif'), fontPath('serif', 'italic')] : [])
		],
		code: () => import('@tiffin/tools/lib/resume-docx')
	}}
	most={RESUME_LENGTH}
	{length}
>
	{#snippet form()}
		<Part id="contact" name={tr('Your details')} bind:open={open.contact}>
			<label>
				{tr('Full name')}
				<input
					class="input"
					dir="auto"
					maxlength={most.name}
					autocomplete="name"
					spellcheck="false"
					bind:value={now.name}
				/>
			</label>
			<label>
				{tr('Job title')}
				<input
					class="input"
					dir="auto"
					maxlength={most.headline}
					autocomplete="organization-title"
					placeholder={tr('e.g. {example}', { example: 'Operations manager' })}
					bind:value={now.headline}
				/>
			</label>
			<div class="pair">
				<label>
					{tr('Phone')}
					<input
						class="input"
						type="tel"
						maxlength={most.phone}
						autocomplete="tel"
						bind:value={now.phone}
					/>
				</label>
				<label>
					{tr('Email')}
					<input
						class="input"
						type="text"
						inputmode="email"
						dir="ltr"
						autocapitalize="none"
						spellcheck="false"
						maxlength={most.email}
						autocomplete="email"
						bind:value={now.email}
					/>
				</label>
			</div>
			<label>
				{tr('Place')}
				<input class="input" dir="auto" maxlength={most.place} bind:value={now.place} />
			</label>
			<label>
				{tr('Links, one on each line')}
				<textarea
					class="input"
					dir="ltr"
					rows="2"
					autocapitalize="none"
					spellcheck="false"
					maxlength={most.links}
					placeholder={tr('e.g. {example}', { example: 'linkedin.com/in/…' })}
					bind:value={now.links}></textarea>
			</label>
			<PhotoField bind:photo={now.photo} />
		</Part>

		{#each now.sections as section, i (section.id)}
			{@render gap(now.sections, i)}
			<Part
				id={section.id}
				bind:name={section.heading}
				bind:open={open[section.id]}
				bind:hidden={section.hidden}
				unnamed={headingOf(section.kind)}
				most={most.heading}
				up={i > 0}
				down={i < now.sections.length - 1}
				onmove={(by: 1 | -1) => {
					const [moved] = now.sections.splice(i, 1);
					now.sections.splice(i + by, 0, moved!);
				}}
				onremove={() =>
					work.remove(now.sections, i, section.heading.trim() || headingOf(section.kind))}
			>
				{#if section.kind === 'own'}
					<label>
						{tr('Title')}
						<input
							class="input"
							id="{section.id}-heading"
							dir="auto"
							maxlength={most.heading}
							bind:value={section.heading}
						/>
					</label>
				{/if}
				{#if section.kind === 'own'}
					<label>
						{tr('Text')}
						<textarea
							class="input"
							dir="auto"
							rows="3"
							maxlength={most.text}
							bind:value={section.text}></textarea>
					</label>
				{:else if hasText(section.kind)}
					<!-- The part's own heading names it. -->
					<textarea
						class="input"
						id="{section.id}-0"
						dir="auto"
						rows="4"
						aria-labelledby={section.id}
						aria-describedby={HINTS[section.kind] && `${section.id}-hint`}
						maxlength={most.text}
						bind:value={section.text}></textarea>
					{#if HINTS[section.kind]}
						<p class="hint" id="{section.id}-hint">{tr(HINTS[section.kind])}</p>
					{/if}
				{/if}
				{#if hasEntries(section.kind)}
					{#each section.entries as entry, k (entry.id)}
						{@render gap(section.entries, k)}
						<EntryFields
							bind:entry={section.entries[k]!}
							kind={section.kind}
							unnamed="{section.heading.trim() || headingOf(section.kind)} {k + 1}"
							first="{section.id}-{k}"
							up={k > 0}
							down={k < section.entries.length - 1}
							onmove={(by: 1 | -1) => {
								const [moved] = section.entries.splice(k, 1);
								section.entries.splice(k + by, 0, moved!);
							}}
							onremove={(name: string) => work.remove(section.entries, k, name)}
						/>
					{/each}
					{@render gap(section.entries, section.entries.length)}
					<div>
						<Button
							size="sm"
							icon="plus"
							disabled={section.entries.length >= most.entries}
							onclick={async () => {
								section.entries.push(blankEntry());
								await focus(`${section.id}-${section.entries.length - 1}`);
							}}
						>
							{tr('Add')}
						</Button>
					</div>
				{/if}
			</Part>
		{/each}
		{@render gap(now.sections, now.sections.length)}

		<AddList
			label={tr('Add section')}
			options={kinds}
			disabled={now.sections.length >= most.sections}
			onadd={(id) => add(id as SectionKind)}
		/>
	{/snippet}
</Desk>
