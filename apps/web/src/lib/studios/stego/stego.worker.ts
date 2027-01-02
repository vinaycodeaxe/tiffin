/// <reference lib="webworker" />
// Pictures with all their pixels, off the main thread. A worker of its own, so this code loads only with this tool.
import * as jobs from '#lib/engine/jobs/stego.js';
import { work, type WorkMessage } from '#lib/engine/work.js';

self.onmessage = ({ data }: MessageEvent<WorkMessage>) => work(data, () => Promise.resolve(jobs));
