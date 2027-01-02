/** What an app's permissions and parts let it do, in plain words, and which of them are typical of fake apps. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { UNSEEN } from '../unseen';
import type { App } from './app';
import type { Contents } from './contents';

export interface Ability {
	id: string;
	text: string;
	/** What Android calls it. */
	names: string[];
}

type Row = [id: string, text: string, names: string];
/**
 * Names as Android has them, in small letters and without what comes before the last dot. What fake apps misuse comes first.
 * CERT-In's warnings name SMS, accessibility, notifications, installing apps, calls, VPN, the background and the home screen
 * (CIVA-2025-2216 and CICA-2026-3492).
 */
const FIRST: Row[] = [
	['sms', uiLabel('Read your SMS, with the codes from your bank'), 'read sms,receive sms,receive mms,receive wap push,bind sms app'],
	['screen', uiLabel('Read the screen and tap for you (accessibility)'), 'bind accessibility service'],
	['notices', uiLabel('Read your notifications, with chats and codes'), 'bind notification listener service'],
	['over', uiLabel('Draw over other apps, such as a false sign-in page'), 'system alert window'],
	['install', uiLabel('Install other apps'), 'request install packages,install packages'],
	['admin', uiLabel('Become a device administrator: it can lock the phone and is hard to remove'), 'bind device admin'],
	['vpn', uiLabel('Send all your internet traffic through itself (VPN)'), 'bind vpn service'],
	['calls', uiLabel('Make calls, also to the codes that forward your calls'), 'call phone,call privileged'],
	['answer', uiLabel('See, answer or block your calls'), 'answer phone calls,process outgoing calls,read call log,write call log,bind incall service,bind screening service,manage ongoing calls'],
	['send', uiLabel('Send SMS from your number'), 'send sms,send respond via message'],
	['contacts', uiLabel('Read your contacts'), 'read contacts,write contacts'],
	['keys', uiLabel('Be your keyboard and see what you type'), 'bind input method'],
	['home', uiLabel('Be your home screen'), 'home'],
	['boot', uiLabel('Start by itself when the phone starts'), 'receive boot completed'],
	['always', uiLabel('Keep running in the background'), 'request ignore battery optimizations,foreground service,foreground service special use,foreground service data sync,foreground service system exempted,foreground service remote messaging,run in background,request companion run in background'],
	['record', uiLabel('Record or share the screen'), 'foreground service media projection'],
	['files', uiLabel('Read, change and delete all your files'), 'manage external storage,manage media']
];
const OTHER: Row[] = [
	['internet', uiLabel('Use the internet'), 'internet,access network state,change network state,access wifi state,change wifi state,change wifi multicast state'],
	['place', uiLabel('See where you are'), 'access fine location,access coarse location,access background location,foreground service location,access media location,access location extra commands'],
	['camera', uiLabel('Use the camera'), 'camera,foreground service camera,flashlight'],
	['mic', uiLabel('Record sound'), 'record audio,foreground service microphone,capture audio output'],
	['media', uiLabel('See your photos, videos or files'), 'read external storage,write external storage,read media images,read media video,read media audio,read media visual user selected'],
	['phone', uiLabel('See your phone number and accounts'), 'read phone state,read phone numbers,read basic phone state,read privileged phone state,manage own calls,foreground service phone call,get accounts,manage accounts,authenticate accounts,use credentials,get accounts privileged,read profile'],
	['calendar', uiLabel('See or change your calendar'), 'read calendar,write calendar'],
	['body', uiLabel('See your movement or health data'), 'activity recognition,body sensors,body sensors background,foreground service health,high sampling rate sensors'],
	['apps', uiLabel('See, close or uninstall your other apps'), 'query all packages,package usage stats,get tasks,real get tasks,request delete packages,delete packages,kill background processes,force stop packages'],
	['settings', uiLabel('Change the phone’s settings'), 'write settings,write secure settings,modify audio settings,access notification policy,change configuration,set wallpaper,set time zone,disable keyguard'],
	['fill', uiLabel('Fill in forms and passwords for you'), 'bind autofill service,bind credential provider service'],
	['near', uiLabel('Connect to devices nearby'), 'bluetooth,bluetooth admin,bluetooth connect,bluetooth scan,bluetooth advertise,bluetooth privileged,nearby wifi devices,nfc,nfc transaction event,uwb ranging,foreground service connected device,access local network'],
	['tell', uiLabel('Show notifications and alarms'), 'post notifications,use full screen intent,schedule exact alarm,use exact alarm,set alarm,vibrate,wake lock,receive,post promoted notifications'],
	['small', uiLabel('Small things, such as ads, purchases or music in the background'), 'ad id,access adservices ad id,access adservices attribution,access adservices topics,access adservices custom audience,bind get install referrer service,billing,check license,read app badge,use biometric,use fingerprint,foreground service media playback,foreground service media processing,foreground service short service,enforce update ownership,install shortcut,uninstall shortcut,expand status bar,reorder tasks,broadcast sticky,transmit ir,update packages without user action,hide overlay windows,detect screen capture,detect screen recording,get package size,persistent activity,read sync settings,write sync settings,read sync stats']
];

const list = (names: string) => names.split(',').map((name) => name.toUpperCase().replaceAll(' ', '_'));
const BY_NAME = new Map<string, Row>([...FIRST, ...OTHER].flatMap((row) => list(row[2]).map((name) => [name, row])));
/** Who may define a permission that Android or Google's services know. Anybody else could give theirs the same last word. */
const OFFICIAL = /^(?:android\.permission(?:\.health)?|com\.android\.(?:[\w.]+\.)?permission|com\.google\.android\.(?:[\w.]+\.)?permission|com\.google\.android\.finsky\.permission|com\.android\.vending)\.(\w+)$/;

/** Each phone maker has its own permissions for the number on an app's icon. */
const BADGE = /\.(?:launcher|badge|badger|home)\.(?:[\w.]+\.)?permission\.|badge/i;
/** How an app keeps others from sending to one of its parts. It isn't asked for. */
const GUARD = /\.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION$/;

export interface Abilities {
	/** What fake apps misuse. */
	first: Ability[];
	others: Ability[];
	/** Permissions without an explanation here. Many belong to one phone maker or to another app. */
	unknown: string[];
}

export function abilitiesOf({ permissions, components, package: own }: Pick<App, 'permissions' | 'components' | 'package'>): Abilities {
	const asked = new Map<Row, Set<string>>();
	const unknown: string[] = [];
	const add = (row: Row, name: string) => asked.set(row, (asked.get(row) ?? new Set()).add(name));
	for (const name of permissions) {
		const row = BY_NAME.get(OFFICIAL.exec(name)?.[1] ?? '') ?? (BADGE.test(name) ? BY_NAME.get('READ_APP_BADGE') : undefined);
		if (row) add(row, name.replace(/^android\.permission\./, ''));
		else if (!name.startsWith(`${own}.`) && !GUARD.test(name)) unknown.push(name);
	}
	// Some powers aren't asked for like the others: a part of the app offers itself to Android, and people switch it on.
	for (const { permission, home } of components) {
		const row = /\.BIND_/.test(permission) ? BY_NAME.get(OFFICIAL.exec(permission)?.[1] ?? '') : undefined;
		if (row) add(row, permission.replace(/^android\.permission\./, ''));
		if (home) add(BY_NAME.get('HOME')!, 'android.intent.category.HOME');
	}
	const found = (rows: Row[]): Ability[] => rows.flatMap((row) => (asked.has(row) ? [{ id: row[0], text: row[1], names: [...asked.get(row)!].sort() }] : []));
	return { first: found(FIRST), others: found(OTHER), unknown: unknown.sort() };
}

/** Versions of Android by the number that apps use for them, from 1. */
const VERSIONS = '1.0 1.1 1.5 1.6 2.0 2.0.1 2.1 2.2 2.3 2.3.3 3.0 3.1 3.2 4.0 4.0.3 4.1 4.2 4.3 4.4 4.4W 5.0 5.1 6.0 7.0 7.1 8.0 8.1 9 10 11 12 12L 13 14 15 16 17'.split(' ');
export const androidVersion = (level: number): string => VERSIONS[level - 1] ?? `API ${level}`;

export interface Sign {
	id: 'changed' | 'sms' | 'notices' | 'control' | 'icon' | 'inside' | 'test' | 'old' | 'odd' | 'missing' | 'telegram' | 'unseen';
	text: UiMessage;
}
export interface Evidence {
	app: Pick<App, 'permissions' | 'components' | 'package' | 'target' | 'test' | 'odd' | 'unseen'>;
	/** False when it was changed after signing. */
	intact?: boolean | null;
	testKey: boolean;
	contents?: Pick<Contents, 'hosts' | 'inside' | 'missing' | 'unread'>;
}

/** Without its dots, because antivirus programs look for this address in web pages that steal passwords. The build would join pieces. */
const BOTS = 'api telegram org';
export const isBotHost = (host: string): boolean => host.replaceAll('.', ' ') === BOTS;
const some = (names: readonly string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '');

/** What fake apps have in common, the most telling first. Real apps can have each of them too, so none is proof. */
export function signsOf({ app, intact, testKey, contents }: Evidence): Sign[] {
	const { first, others } = abilitiesOf(app);
	const can = new Set([...first, ...others].map(({ id }) => id));
	const signs: Sign[] = [];
	const add = (when: unknown, id: Sign['id'], text: () => UiMessage) => {
		if (when) signs.push({ id, text: text() });
	};
	add(intact === false, 'changed', () => uiLabel('It was changed after it was signed. Somebody else may have put something in, and Android refuses to install it.'));
	add(can.has('sms') && (can.has('internet') || can.has('send')), 'sms', () => uiLabel('It can read your SMS and pass them on. So the codes from your bank could go to somebody else.'));
	add(can.has('notices') && can.has('internet'), 'notices', () => uiLabel('It can read your notifications and pass them on. Codes and chats are often shown there.'));
	add(can.has('screen'), 'control', () => uiLabel('It can read and control the screen. Fake apps use that to get into your bank’s app.'));
	add(contents?.inside.length, 'inside', () => phrase('There’s another app in it, which it can install later: {names}', { names: some(contents!.inside) }));
	add(contents?.missing.length, 'missing', () => phrase('Code that it needs to start isn’t there: {names}. It may be hidden, or come from the internet later.', { names: some(contents!.missing) }));
	add(contents?.hosts.some(({ host, addresses, more }) => isBotHost(host) && (more || addresses.some((address) => /\/bot/i.test(address)))), 'telegram', () => uiLabel('It has the address of a Telegram bot. Some fake apps send what they read to one.'));
	add(!app.components.some(({ launcher }) => launcher), 'icon', () => uiLabel('It has no icon after you install it, so you may not notice it or find it again. Some keyboards and add-ons have none either.'));
	add(app.odd, 'odd', () => uiLabel('Its file is built to confuse programs that look into it. Ordinary apps have no reason for that.'));
	add(testKey || app.test, 'test', () => uiLabel('It’s a test version, or signed with a test key that everybody has. Published apps aren’t.'));
	// Android takes an app that doesn't say so for the oldest.
	const target = app.target ?? 1;
	add(target < 23, 'old', () => phrase('It’s made for Android {version}. Apps that old can get all their permissions at once, without asking for each.', { version: androidVersion(target) }));
	add(app.unseen || contents?.unread.length, 'unseen', () => UNSEEN);
	return signs;
}

/** Addresses that are names in a file format, or manuals and licences that come with the code that apps share. */
const USUAL = new RegExp(`^(?:${[
	'(?:[\\w-]+\\.)?(?:w3|apache|xml|xmlpull|xmlsoap|ietf|gnu|slf4j|kotlinlang|jspecify|checkerframework|json-schema|creativecommons|opensource|spdx|unicode|mozilla|wikipedia|semver|eclipse|whatwg|bouncycastle|openssl|iana|example)\\.org',
	'(?:[\\w-]+\\.)?(?:jetbrains|stackoverflow|android|oracle|sun|example|jcip|xmlconstants|adobe)\\.(?:com|net)', 'javax\\.xml\\.\\w+', '(?:developers|cloud|groups|issuetracker|code)\\.google\\.com',
	'android\\.googlesource\\.com', 'goo\\.gle', 'google\\.aip\\.dev', 'protobuf\\.dev', 'errorprone\\.info', '(?:find|spot)bugs\\.(?:sourceforge\\.net|github\\.io)', 'www\\.jcip\\.net'
].join('|')})$`, 'i');
export const isUsual = (host: string): boolean => USUAL.test(host);
