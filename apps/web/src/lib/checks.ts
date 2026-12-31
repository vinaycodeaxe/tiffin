import { checksOf } from '../../checks.config.js';
import { SITE } from './site';

/** What independent services find when they test this site. Pages that only link to it have SITE.checked. */
export const checks = checksOf(SITE.url);
