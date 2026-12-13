#!/usr/bin/env node
// Writes Cloudflare's `_headers` (from security.config.js) and `.assetsignore` into static/ before
// each build, so the adapter copies them to build/. Both are generated — don't edit by hand.
import { writeFileSync } from 'node:fs';
import { cloudflareHeaders } from '../security.config.js';

const dir = new URL('../static/', import.meta.url);
writeFileSync(new URL('_headers', dir), cloudflareHeaders());
// Model files are served from R2 by worker/index.ts (some exceed the 25 MiB static-asset limit).
writeFileSync(new URL('.assetsignore', dir), 'models\n');
console.log('wrote static/_headers and static/.assetsignore');
