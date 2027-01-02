/** What Windows keeps as numbers about levels and sign-ins. The page needs these too, so they're apart from the rest. */
import { uiLabel } from '@tiffin/core';

/** The ID of an event whose content can't be read. */
export const UNREADABLE = 65_535;

export const LEVELS: Record<number, string> = {
	0: uiLabel('Information'),
	1: uiLabel('Critical'),
	2: uiLabel('Error'),
	3: uiLabel('Warning'),
	4: uiLabel('Information'),
	5: uiLabel('Verbose')
};

/** How somebody signed in. */
export const LOGON_TYPES: Record<number, string> = {
	2: uiLabel('At the computer'),
	3: uiLabel('Over the network'),
	4: uiLabel('As a scheduled task'),
	5: uiLabel('As a service of Windows'),
	7: uiLabel('Unlocked the screen'),
	8: uiLabel('Over the network, with a readable password'),
	9: uiLabel('As another account'),
	10: uiLabel('Remote Desktop'),
	11: uiLabel('At the computer'),
	12: uiLabel('Remote Desktop'),
	13: uiLabel('Unlocked the screen')
};

/** Why a sign-in failed: Windows' own codes, and those of Kerberos for a domain. */
const REASONS: [text: string, windows: number[], kerberos: number[]][] = [
	[uiLabel('Wrong password'), [0xc000006a], [0x18]],
	[uiLabel('There’s no such account'), [0xc0000064], [0x6]],
	[uiLabel('Wrong name or password'), [0xc000006d], []],
	[uiLabel('The account is locked'), [0xc0000234], []],
	[uiLabel('The account is turned off'), [0xc0000072], []],
	[uiLabel('The account is turned off, locked or expired'), [], [0x12]],
	[uiLabel('The password has to be changed first'), [0xc0000071, 0xc0000224], [0x17]],
	[uiLabel('The account has expired'), [0xc0000193], []],
	[uiLabel('Not allowed at this time or from this computer'), [0xc000006f, 0xc0000070], [0xc]],
	[uiLabel('This account may not sign in this way'), [0xc000006e, 0xc000015b, 0xc0000413], []],
	[uiLabel('The clocks are too far apart'), [0xc0000133], [0x25]]
];
export function reason(code: number, kerberos = false): string | undefined {
	return REASONS.find(([, windows, ticket]) => (kerberos ? ticket : windows).includes(code))?.[0];
}
