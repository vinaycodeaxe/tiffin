/** What the text list extractor finds. Apart from the finder itself, which needs the long list of domain endings. */
import { uiLabel } from '@tiffin/core';

export const KINDS = ['Email addresses', uiLabel('Web links'), 'Phone numbers', uiLabel('Domains'), uiLabel('IP addresses'), uiLabel('File hashes'), uiLabel('CVE numbers'), 'ISO dates', uiLabel('Hashtags')] as const;
export type Kind = (typeof KINDS)[number];
