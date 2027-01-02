/** How easily a password is guessed. In the worker, as learning all the words takes a phone a second or two. */
import { passwordChecker, type Checker } from '@tiffin/tools/security/password-check';

let made: Promise<Checker> | undefined;

/** Has the words learned before there's a password. */
export const ready = async () => void (await (made ??= passwordChecker()));
export const check = async (password: string) => (await (made ??= passwordChecker()))(password);
