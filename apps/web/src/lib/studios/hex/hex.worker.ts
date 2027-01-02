/// <reference lib="webworker" />
// Searches files off the main thread. A worker of its own, so this code loads only with the hex editor.
import * as jobs from '#lib/engine/jobs/hex.js';
import { work, type WorkMessage } from '#lib/engine/work.js';

self.onmessage = ({ data }: MessageEvent<WorkMessage>) => work(data, () => Promise.resolve(jobs));
