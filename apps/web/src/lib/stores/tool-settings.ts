import type { Category } from '@tiffin/core';

const prefix = 'tiffin:tool-settings:';
export type SettingsTool = `${Category}.${string}`;

// Only closed display/export choices. No free text, numbers, paths, selected fields or document data.
const choices = {
	format: ['png', 'jpeg', 'webp', 'csv', 'json', 'pdf', 'txt'],
	chart: ['bar', 'line'],
	palette: ['light', 'dark'],
	sort: ['name', 'size', 'type'],
	units: ['bytes', 'decimal', 'binary'],
	marker: ['label', 'block'],
	lineNumbers: [true, false],
	wrap: [true, false],
	loop: [true, false]
} as const;

export type SafeSettings = { [K in keyof typeof choices]?: (typeof choices)[K][number] };

function key(tool: SettingsTool) {
	if (!/^[a-z]+\.[a-z][a-z0-9-]{0,62}$/.test(tool)) throw new Error('Invalid tool ID');
	return prefix + tool;
}

function checked(input: unknown): SafeSettings {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new Error('Invalid settings');
	const entries: [string, unknown][] = Object.entries(input);
	if (!entries.length) throw new Error('No settings selected');
	for (const [name, value] of entries) {
		const allowed = Object.entries(choices).find(([k]) => k === name)?.[1];
		if (!allowed?.some((option) => option === value)) throw new Error('Unsupported setting');
	}
	return Object.fromEntries(entries);
}

export function readToolSettings(tool: SettingsTool): SafeSettings | null {
	const raw = localStorage.getItem(key(tool));
	if (raw === null) return null;
	if (raw.length > 512) throw new Error('Invalid settings');
	return checked(JSON.parse(raw));
}

export function saveToolSettings(tool: SettingsTool, values: SafeSettings) {
	localStorage.setItem(key(tool), JSON.stringify(checked(values)));
}

export function toolSettingKeys() {
	return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
}

export function removeToolSettings(tool?: SettingsTool) {
	for (const k of tool ? [key(tool)] : toolSettingKeys()) localStorage.removeItem(k);
}
