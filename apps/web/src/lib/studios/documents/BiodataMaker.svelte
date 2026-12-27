<script lang="ts">
	import { tick } from 'svelte';
	import type { ToolMeta } from '@tiffin/core';
	import {
		BIODATA_LENGTH,
		BIODATA_LIMITS,
		biodataDesigns,
		biodataLanguages,
		biodataTexts,
		blankBiodata,
		blankField,
		blankGroup,
		fieldKeys,
		fieldName,
		groupKeys,
		groupName,
		openings,
		readBiodata,
		sampleBiodata,
		translateBiodata,
		type Biodata,
		type BiodataGroup,
		type BiodataLanguage,
		type FieldKey,
		type GroupKey
	} from '@tiffin/tools/lib/biodata';
	import { colourOf } from '@tiffin/tools/lib/document-text';
	import { usualPaper } from '@tiffin/tools/lib/paper';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { samplePortrait } from '../sample-portrait.js';
	import AddList from './AddList.svelte';
	import { layBiodata } from './biodata-document.js';
	import BiodataBorder from './BiodataBorder.svelte';
	import BiodataThumb from './BiodataThumb.svelte';
	import Desk from './Desk.svelte';
	import FieldRow from './FieldRow.svelte';
	import Part from './Part.svelte';
	import { cutPhoto } from './photo.js';
	import PhotoField from './PhotoField.svelte';
	import Removed from './Removed.svelte';
	import { bothWeights, photoOpens, Sheets } from './sheets.svelte.js';
	import { Work } from './work.svelte.js';

	let { tool }: { tool: ToolMeta } = $props();
	const most = BIODATA_LIMITS;
	const home = usualPaper();

	/** The photo in a sample. */
	let portrait = '';
	const work = new Work<Biodata>({
		kind: 'biodata',
		blank: (like) => {
			const { design, colour, onePage } = like ?? blankBiodata();
			const usual = language.current === 'hi' ? 'hi' : 'en';
			return {
				...blankBiodata(like?.paper ?? home, like?.language ?? usual),
				design,
				colour,
				onePage
			};
		},
		sample: (like) => sampleBiodata(like, portrait),
		ready: async () => (portrait ||= await cutPhoto(samplePortrait(), { zoom: 1, x: 50, y: 50 })),
		read: readBiodata,
		speak: (biodata, to) => translateBiodata(biodata, to as BiodataLanguage),
		opens: photoOpens
	});
	const sheets = new Sheets<Biodata>(layBiodata);
	const now = $derived(work.now);
	const length = $derived(biodataTexts(now).reduce((n, text) => n + text.length, 0));

	async function speak(to: string) {
		work.speak(to);
		// A sample's answers change with its field names.
		if (work.untouched) await work.sample();
	}

	/** Words at the top: none, some from the list or the person's own. */
	let own = $state(false);
	/** Their own, while others are chosen. */
	let words = '';
	$effect.pre(() => {
		// They belong to the form that's open.
		void work.now;
		own = false;
		words = '';
	});
	const chosen = $derived(
		own || (now.opening && !openings.includes(now.opening)) ? 'own' : now.opening
	);

	/** Which parts of the form are open. */
	let open = $state<Record<string, boolean>>({ top: true });
	$effect(() => {
		const [first] = now.groups;
		if (first && open[first.id] === undefined && first.key === 'personal') open[first.id] = true;
	});

	const used = $derived(new Set(now.groups.flatMap((g) => g.fields.map((f) => f.key))));
	const more = $derived([
		...fieldKeys
			.filter((key) => !used.has(key))
			.map((key) => ({ id: key, name: fieldName(key, now.language), lang: now.language })),
		{ id: 'own', name: tr('Your own field') }
	]);
	const groups = $derived(
		groupKeys.map((key) => ({
			id: key,
			name: key === 'own' ? tr('Other') : groupName(key, now.language),
			lang: key === 'own' ? undefined : now.language
		}))
	);

	async function focus(id: string) {
		await tick();
		document.getElementById(id)?.focus();
	}

	async function addField(group: BiodataGroup, id: string) {
		const field = blankField(id === 'own' ? '' : (id as FieldKey), now.language);
		group.fields.push(field);
		await focus(field.key ? field.id : `${field.id}-name`);
	}

	async function addGroup(key: GroupKey) {
		const group = blankGroup(key, now.language);
		// Only fields that aren't there yet.
		group.fields = group.fields.filter((field) => !field.key || !used.has(field.key));
		now.groups.push(group);
		open[group.id] = true;
		await focus(group.id);
	}

	async function restore() {
		const item = work.removed?.item as { id: string } | undefined;
		work.restore();
		if (item) await focus(item.id);
	}
</script>

{#snippet thumb(design: string, colour: string)}<BiodataThumb {design} {colour} />{/snippet}

{#snippet border(width: number, height: number)}
	<BiodataBorder design={now.design} colour={colourOf(now.colour)} {width} {height} />
{/snippet}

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
	designs={biodataDesigns}
	languages={[...biodataLanguages]}
	{thumb}
	{border}
	onlanguage={speak}
	pictures
	stock={{
		fonts: bothWeights('calibri', 'cambria', 'devanagari'),
		code: () => import('@tiffin/tools/lib/biodata-docx')
	}}
	most={BIODATA_LENGTH}
	{length}
>
	{#snippet form()}
		<Part id="top" name={tr('Photo and title')} bind:open={open.top}>
			<PhotoField bind:photo={now.photo} />
			<label>
				{tr('Words at the top')}
				<select
					class="input"
					value={chosen}
					onchange={async (e) => {
						const { value } = e.currentTarget;
						if (chosen === 'own') words = now.opening;
						own = value === 'own';
						now.opening = own ? words : value;
						if (own) await focus('opening');
					}}
				>
					<option value="">{tr('None')}</option>
					{#each openings as usual (usual)}<option value={usual}>{usual}</option>{/each}
					<option value="own">{tr('Your own words')}</option>
				</select>
			</label>
			{#if chosen === 'own'}
				<label>
					{tr('Your own words')}
					<input
						class="input"
						id="opening"
						dir="auto"
						autocomplete="off"
						maxlength={most.opening}
						bind:value={now.opening}
					/>
				</label>
			{/if}
			<label>
				{tr('Title')}
				<input
					class="input"
					dir="auto"
					autocomplete="off"
					maxlength={most.heading}
					bind:value={now.heading}
				/>
			</label>
		</Part>

		{#each now.groups as group, i (group.id)}
			{@render gap(now.groups, i)}
			<Part
				id={group.id}
				bind:name={group.heading}
				bind:open={open[group.id]}
				bind:hidden={group.hidden}
				unnamed={tr('Other')}
				most={most.heading}
				up={i > 0}
				down={i < now.groups.length - 1}
				onmove={(by: 1 | -1) => {
					const [moved] = now.groups.splice(i, 1);
					now.groups.splice(i + by, 0, moved!);
				}}
				onremove={() => work.remove(now.groups, i, group.heading.trim() || tr('Other'))}
			>
				<div class="rows">
					{#each group.fields as field, k (field.id)}
						{@render gap(group.fields, k)}
						<FieldRow
							bind:field={group.fields[k]!}
							lang={now.language}
							up={k > 0}
							down={k < group.fields.length - 1}
							onmove={(by: 1 | -1) => {
								const [moved] = group.fields.splice(k, 1);
								group.fields.splice(k + by, 0, moved!);
							}}
							onremove={(name: string) => work.remove(group.fields, k, name)}
						/>
					{/each}
					{@render gap(group.fields, group.fields.length)}
				</div>
				<AddList
					label={tr('Add field')}
					options={more}
					disabled={group.fields.length >= most.fields}
					onadd={(id: string) => addField(group, id)}
				/>
			</Part>
		{/each}
		{@render gap(now.groups, now.groups.length)}

		<AddList
			label={tr('Add section')}
			options={groups}
			disabled={now.groups.length >= most.groups}
			onadd={(id) => addGroup(id as GroupKey)}
		/>
	{/snippet}
</Desk>

<style>
	.rows {
		display: grid;
		gap: var(--s-3);
	}
</style>
