/** What it takes to run something, to show it and to look after it, in one piece: pages load it with the first file (task.svelte.ts). */
import { executor } from '#lib/engine/executor.js';
import { loadEngine, RunState } from '#lib/engine/run.svelte.js';
import * as screen from './screen.js';
import { tab } from './tab.svelte.js';
import TaskCenter from './TaskCenter.svelte';
import { tasks } from './tasks.svelte.js';

Object.assign(tab, { tasks, TaskCenter, screen });

export { executor, loadEngine, RunState, tasks };
