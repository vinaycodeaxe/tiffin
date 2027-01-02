/// <reference lib="webworker" />
// Ends a run of the worker that has started this one, when a pause begins. That one can't do it while it computes. And the page
// must not get hold of an engine's memory: browsers don't count what's shared, so all of it could stay long after the engine.
import { markPauses, type Marks } from './pause';

self.onmessage = ({ data }: MessageEvent<Marks>) => markPauses(...data);
