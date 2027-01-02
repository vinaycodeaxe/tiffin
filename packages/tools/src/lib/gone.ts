/** Files that can't be read any more. Apart from row-export.ts, so that every worker can use it. */
import { uiLabel } from '@tiffin/core';

/** Browsers stop reading a chosen file once another app has changed, moved or deleted it. */
export const goneMessage = uiLabel('This file has changed or moved since you opened it. Choose it again.');

/** Safari gives it the second name. */
export const isGone = (error: unknown): boolean => /^Not(?:Readable|Found)Error$/.test((error as Error | undefined)?.name ?? '');
