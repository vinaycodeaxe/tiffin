import { defineTool } from '../lib/util';

export const zip = defineTool({
	id: 'archive.zip',
	version: 1,
	title: 'Create ZIP',
	summary: 'Bundle files into one .zip.',
	category: 'archive',
	keywords: ['zip', 'compress folder', 'archive', 'bundle', 'package'],
	icon: 'folder-archive',
	kind: 'transform',
	accepts: ['*/*'],
	produces: ['application/zip'],
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 2,
	params: [
		{ id: 'name', label: 'Archive name', type: 'text', default: 'files.zip' },
		{
			id: 'level',
			label: 'Compression',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Smart (skip already-compressed files)' },
				{ value: 'store', label: 'None (fastest)' },
				{ value: 'max', label: 'Maximum' }
			],
			advanced: true
		}
	],
	seo: {
		answer: 'Zip files together in your browser — already-compressed photos and videos are stored as-is so it stays fast.',
		steps: ['Drop files.', 'Name the archive.', 'Press Run.']
	}
});

export const unzip = defineTool({
	id: 'archive.unzip',
	version: 1,
	title: 'Extract ZIP',
	summary: 'Open .zip archives and pick the files you need.',
	category: 'archive',
	keywords: ['unzip', 'extract', 'open zip', 'decompress', 'archive'],
	icon: 'folder-open',
	kind: 'transform',
	accepts: ['application/zip'],
	produces: ['*/*'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 4,
	params: [{ id: 'skipHidden', label: 'Skip system files (__MACOSX, .DS_Store)', type: 'boolean', default: true }],
	seo: {
		answer: 'Extract ZIP files without installing anything; zip bombs and path tricks are blocked.',
		steps: ['Drop a .zip.', 'Press Run.', 'Save the files you need.']
	}
});
