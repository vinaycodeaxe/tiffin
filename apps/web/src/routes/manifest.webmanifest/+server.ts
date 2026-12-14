import { link } from '#lib/paths.js';

export const prerender = true;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** Web app manifest, generated so that every URL in it carries the deployment's base path. */
export function GET(): Response {
	const icon192 = [{ src: link('/icons/icon-192.png'), sizes: '192x192' }];
	const shortcut = (name: string, path: `/${string}`) => ({
		name,
		url: link(path),
		icons: icon192
	});
	const manifest = {
		id: link('/'),
		name: 'Tiffin — private file tools',
		short_name: 'Tiffin',
		description:
			'PDF, image, audio and data tools plus one-click recipes. Everything runs on your device — no uploads, works offline.',
		lang: 'en',
		dir: 'ltr',
		start_url: link('/?source=pwa'),
		scope: link('/'),
		display: 'standalone',
		display_override: ['window-controls-overlay', 'standalone'],
		orientation: 'any',
		background_color: '#0e0f12',
		theme_color: '#0e0f12',
		categories: ['productivity', 'utilities'],
		icons: [
			{ src: link('/icons/icon-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: link('/icons/icon-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
			{
				src: link('/icons/maskable-512.png'),
				sizes: '512x512',
				type: 'image/png',
				purpose: 'maskable'
			},
			{ src: link('/icons/icon.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
		],
		shortcuts: [
			shortcut('Compress PDF', '/tools/compress-pdf'),
			shortcut('Merge PDF', '/tools/merge-pdf'),
			shortcut('Fill & sign PDF', '/tools/fill-sign-pdf'),
			shortcut('Remove background', '/tools/remove-background'),
			shortcut('Recipes', '/recipes')
		],
		file_handlers: [
			{
				action: link('/open'),
				accept: {
					'application/pdf': ['.pdf'],
					'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.heic', '.heif', '.gif', '.svg'],
					'video/*': ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.3gp'],
					'audio/*': ['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.flac', '.aac'],
					'text/csv': ['.csv'],
					'text/plain': ['.txt'],
					'text/markdown': ['.md'],
					'text/html': ['.html', '.htm'],
					'text/vtt': ['.vtt'],
					'application/x-subrip': ['.srt'],
					'application/json': ['.json'],
					'application/zip': ['.zip'],
					[DOCX]: ['.docx'],
					[XLSX]: ['.xlsx'],
					[PPTX]: ['.pptx']
				},
				launch_type: 'single-client'
			}
		],
		share_target: {
			action: link('/share'),
			method: 'POST',
			enctype: 'multipart/form-data',
			params: {
				title: 'title',
				files: [
					{
						name: 'files',
						accept: [
							'application/pdf',
							'image/*',
							'audio/*',
							'video/*',
							'text/csv',
							'text/plain',
							'text/markdown',
							'text/html',
							'text/vtt',
							'application/x-subrip',
							'application/json',
							'application/zip',
							DOCX,
							XLSX,
							PPTX,
							'.pdf',
							'.csv',
							'.txt',
							'.md',
							'.html',
							'.srt',
							'.vtt',
							'.json',
							'.zip',
							'.docx',
							'.xlsx',
							'.pptx'
						]
					}
				]
			}
		},
		launch_handler: { client_mode: 'focus-existing' }
	};
	return new Response(JSON.stringify(manifest), {
		headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' }
	});
}
