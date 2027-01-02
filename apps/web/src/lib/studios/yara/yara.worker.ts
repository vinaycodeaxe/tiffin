/// <reference lib="webworker" />
// Runs the rules, so that it can be ended when they never come to an end. This code loads only with this tool.
import * as jobs from '#lib/engine/jobs/yara.js';
import { work, type WorkMessage } from '#lib/engine/work.js';

self.onmessage = ({ data }: MessageEvent<WorkMessage>) => work(data, () => Promise.resolve(jobs));
