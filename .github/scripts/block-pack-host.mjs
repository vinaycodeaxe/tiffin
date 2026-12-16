// CI never downloads from the pack host (PACKS_URL): the end-to-end tests answer it from local copies
// (apps/web/tests/pack-host.ts). Point both host names at the runner itself so a request that gets past
// the proxy can't spend R2 reads or Azure egress. Run as root before the tests.
import { lookup } from 'node:dns/promises';
import { appendFileSync } from 'node:fs';
import { AZURE_PACKS, R2_PACKS } from '../../apps/web/security.config.js';

const url = process.env.PACKS_URL ?? '';
if (!/^https?:\/\//.test(url)) {
	console.log('No pack host (PACKS_URL) to block.');
	process.exit(0);
}
for (const host of new Set([url, R2_PACKS, AZURE_PACKS].map((u) => new URL(u).hostname))) {
	appendFileSync('/etc/hosts', `\n127.0.0.1 ${host}\n::1 ${host}\n`);
	const addresses = await lookup(host, { all: true });
	const elsewhere = addresses.filter((a) => !['127.0.0.1', '::1'].includes(a.address));
	if (elsewhere.length) {
		console.error(`${host} still resolves to ${elsewhere.map((a) => a.address).join(', ')}`);
		process.exit(1);
	}
	console.log(`${host} now resolves to this machine: nothing in this job can download from it.`);
}
