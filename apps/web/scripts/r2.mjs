// Manual pack releases only. The site's Wrangler deployment needs no R2 binding or write access.
import { execFileSync } from 'node:child_process';
import { CACHE_IMMUTABLE } from '../security.config.js';

/** @param {{ remote: string, local: string, contentType: string, brotli?: boolean }[]} files */
export function uploadToR2(files) {
	const { CLOUDFLARE_ACCOUNT_ID: account, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
	if (!/^[0-9a-f]{32}$/i.test(account ?? '') || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY)
		throw new Error(
			'Set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY for tiffin-packs'
		);
	const s3 = (command, ...args) =>
		execFileSync(
			'aws',
			[
				's3api',
				command,
				'--endpoint-url',
				`https://${account}.r2.cloudflarestorage.com`,
				'--region',
				'auto',
				'--bucket',
				'tiffin-packs',
				'--output',
				'json',
				'--no-cli-pager',
				...args
			],
			{
				encoding: 'utf8',
				env: {
					...process.env,
					AWS_ACCESS_KEY_ID: R2_ACCESS_KEY_ID,
					AWS_SECRET_ACCESS_KEY: R2_SECRET_ACCESS_KEY,
					AWS_SESSION_TOKEN: '',
					AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required'
				}
			}
		);
	// Skip existing objects in one listing. Conditional PUT also protects against concurrent publishers.
	const existing = new Set(JSON.parse(s3('list-objects-v2', '--query', 'Contents[].Key')));
	let added = 0;
	for (const { remote, local, contentType, brotli } of files) {
		if (existing.has(remote)) continue;
		s3(
			'put-object',
			'--if-none-match',
			'*',
			'--storage-class',
			'STANDARD',
			'--key',
			remote,
			'--body',
			local,
			'--content-type',
			contentType,
			'--cache-control',
			brotli ? `${CACHE_IMMUTABLE}, no-transform` : CACHE_IMMUTABLE,
			...(brotli ? ['--content-encoding', 'br'] : [])
		);
		added++;
	}
	console.log(`tiffin-packs: uploaded ${added} file(s), skipped ${files.length - added} existing.`);
}
