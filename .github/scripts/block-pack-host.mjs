// CI never downloads from the pack host (PACKS_URL): the end-to-end tests answer it from local copies
// (apps/web/tests/pack-host.ts). This points its name at the runner itself, so a request that gets past them
// fails instead of quietly using Azure egress. Run as root, before the tests; a no-op without a pack host.
import { lookup } from 'node:dns/promises';
import { appendFileSync } from 'node:fs';

const url = process.env.PACKS_URL ?? '';
const host = /^https?:\/\//.test(url) ? new URL(url).hostname : null;
if (!host) {
	console.log('No pack host (PACKS_URL) to block.');
	process.exit(0);
}
appendFileSync('/etc/hosts', `\n127.0.0.1 ${host}\n::1 ${host}\n`);
const addresses = await lookup(host, { all: true });
const elsewhere = addresses.filter((a) => !['127.0.0.1', '::1'].includes(a.address));
if (elsewhere.length) {
	console.error(`${host} still resolves to ${elsewhere.map((a) => a.address).join(', ')}`);
	process.exit(1);
}
console.log(`${host} now resolves to this machine: nothing in this job can download from it.`);
