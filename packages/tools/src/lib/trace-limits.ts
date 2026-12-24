import { uiLabel } from '@tiffin/core';

// Shared with the catalogue and the preview, which must not import the tracing code.

/** A palette's labels are the bits of a 32-bit set. */
export const MAX_COLOURS = 32;

export const photoNote = uiLabel('This looks like a photo. Photos trace poorly: soft shading and fine texture turn into flat patches.');
