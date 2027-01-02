import { readComment } from './comment';
import type { Box, Part, Request, ShopPage } from './page';
import { claimsOf, signToken, withClaims } from './token';
import { ToolError } from '@tiffin/core';
import { verifyJwtHmac } from '../../lib/codec';

/** The made-up shop's memory: what its server and its visitor's browser know. */
export interface Shop {
	cookies: Record<string, string>;
	comments: { by: string; written: string }[];
	/** The visitor's own mailbox. */
	mails: { words: string; link: string }[];
	/** Codes of links for a new password, and whose they are. */
	codes: Map<string, string>;
	last: number;
	/** The secret key for signatures, and the number of this visit. Random, so that they're nowhere in Tiffin's files. */
	key: string;
}

/** Every second part is what the visitor typed. */
export interface Question {
	sql: string[];
	/** Sent beside the question, for its placeholders. */
	values?: string[];
}
/** Asks the real SQLite about the level's tables. */
export type Ask = (question: Question) => Promise<unknown[][]>;

/** What the last hint fills in. */
export interface Fill {
	address?: string;
	/** By name, hidden ones too. */
	boxes?: Record<string, string>;
	cookies?: Record<string, string>;
	panel?: Panel;
}
export type Panel = 'page' | 'source' | 'cookies';

export interface Level {
	/** Kept with somebody's progress, so it never changes. */
	id: string;
	title: string;
	body: string;
	task: string;
	hints: { hint: string }[];
	why: string;
	/** What to search for to read more. Not translated. */
	term: string;
	fixes: { label: string; why: string; right?: true }[];
	/** Stands for “{name}” in the texts above: code and addresses, which aren't translated. */
	code?: Record<string, string>;
	/** What the shop's server did, and what it does after the repair. */
	before: string;
	after: string;
	flag: string;
	start: string;
	panels: Panel[];
	tables?: Table[];
	/** What the shop asks its database while somebody types. */
	asks?: (typed: Record<string, string>, fixed: boolean) => Question;
	/** Whether the shop sends mail in this level. */
	mail?: true;
	/** Gets the browser ready: cookies, comments of other visitors. */
	prepare?: (shop: Shop, fixed: boolean) => void | Promise<void>;
	visit: (request: Request, shop: Shop, fixed: boolean, ask: Ask) => ShopPage | Promise<ShopPage>;
	fill: (shop: Shop) => Fill | undefined;
}
export interface Table {
	table: string;
	headers: string[];
	rows: Record<string, string | number>[];
}

const randomHex = (bytes: number) =>
	Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const newShop = (): Shop => ({
	cookies: {},
	comments: [],
	mails: [],
	codes: new Map(),
	last: 2040,
	key: randomHex(16)
});

const page = (name: string, parts: Part[], status = 200): ShopPage => ({ name, status, parts: [{ is: 'heading', words: name }, ...parts] });
const words = (text: string): Part => ({ is: 'words', words: text });
const bad = (text: string): Part => ({ is: 'bad', words: text });
const good = (text: string): Part => ({ is: 'good', words: text });
const links = (...list: [words: string, to: string][]): Part => ({ is: 'links', links: list.map(([text, to]) => ({ words: text, to })) });
const facts = (...list: [string, string][]): Part => ({ is: 'facts', facts: list });
const text = (name: string, beside: string, kind: Box['kind'] = 'text', value?: string): Box => ({ name, beside, kind, value });

/** Every level's shop has a front page, and says so when there's no such page. */
export function elsewhere(level: Level, path: string): ShopPage {
	return path === '/'
		? page('Kettle Lane', [words('Tea from four gardens, packed by hand.'), links(['Go on', level.start])])
		: page('Page not found', [bad(`There’s no page at ${path}`), links(['Front page', '/'])], 404);
}

const PRICE = 450;
const rupees = (amount: number) =>
	`${amount < 0 ? '−' : ''}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Math.abs(amount))}`;

const invoices: Record<string, { to: string; tea: string; total: string }> = {
	1039: { to: 'Lalita Sen, 4 Mango Street, Kochi', tea: 'Green Needle, 100 g', total: '₹290' },
	1040: { to: 'Farhan Ali, 21 Lake View, Bhopal', tea: 'Monsoon Masala, 250 g', total: '₹450' },
	1041: { to: 'Joseph Pinto, 9 Church Row, Panaji', tea: 'Rose and Cardamom, 50 g', total: '₹210' },
	1042: { to: 'Asha Rao, 7 Lotus Road, Pune', tea: 'Assam Gold, 500 g', total: '₹760' },
	1043: { to: 'Guest (you)', tea: 'Darjeeling First Flush, 100 g', total: '₹640' }
};

/** The shop's folders. */
const files: Record<string, string> = {
	'/shop/files/brewing.txt': 'How to brew it\n\n1. One spoon for each cup.\n2. Green tea at 75 °C, black tea at 95 °C.\n3. Three minutes, then take the leaves out.',
	'/shop/files/hours.txt': 'Opening hours\n\nMonday to Saturday, 9 to 19.\n\n(The website reads these hours from config/settings.txt.)',
	'/shop/config/settings.txt': 'opens = 9\ncloses = 19\ndatabase_password = flag{only-files-from-a-list}',
	'/shop/pages/home.html': '<h1>Kettle Lane</h1>',
	'/etc/passwd': 'This shop is made up, so nobody lives on its server.'
};

function readFile(name: string): ShopPage {
	const path: string[] = [];
	for (const part of `/shop/files/${name}`.split('/'))
		if (part === '..') path.pop();
		else if (part && part !== '.') path.push(part);
	const full = `/${path.join('/')}`;
	if (Object.hasOwn(files, full)) return page(path.at(-1)!, [{ is: 'file', words: files[full]! }, links(['All downloads', '/downloads'])]);
	const folder = Object.keys(files).some((file) => file.startsWith(full === '/' ? full : `${full}/`));
	return page('Error', [bad(folder ? `${full} is a folder, not a file.` : `There’s no file ${full}`), links(['All downloads', '/downloads'])], folder ? 400 : 404);
}

const staffPage = (flag: string) => page('Good morning, staff', [words('The van from Darjeeling comes at seven. Please be there.'), good(`Door code: ${flag}`)]);
const notStaff = (role: string) => page('Staff only', [bad('This page is for staff.'), facts(['Your role', role || 'none']), links(['Your account', '/account'])], 403);
const account = (role: string) =>
	page('Your account', [facts(['Name', 'guest'], ['Role', role]), links(['Staff only', '/staff'])]);

/** A careless shop shows its visitors what its database said. That the database didn't start is no part of the story. */
function databaseError(error: unknown): Part {
	if (error instanceof ToolError) throw error;
	return bad(`Database error: ${error instanceof Error ? error.message : String(error)}`);
}

const signInQuestion: Level['asks'] = ({ name = '', password = '' }, fixed) =>
	fixed
		? { sql: ['SELECT name, role FROM accounts\nWHERE name = ? AND password = ?'], values: [name, password] }
		: { sql: ["SELECT name, role FROM accounts\nWHERE name = '", name, "' AND password = '", password, "'"] };

const searchQuestion: Level['asks'] = ({ search = '' }, fixed) =>
	fixed
		? { sql: ['SELECT name, price FROM teas\nWHERE public = 1 AND name LIKE ?'], values: [`%${search}%`] }
		: { sql: ["SELECT name, price FROM teas\nWHERE public = 1 AND name LIKE '%", search, "%'"] };

const script = (code: string) => `<script>${code}</script>`;

export const levels: Level[] = [
	{
		id: 'source',
		title: 'Left in the source',
		body: 'A web page is sent to you as text, called its source. Your browser turns the text into what you see, and leaves some parts out.',
		task: 'Find the staff code that somebody forgot in the page.',
		hints: [
			{ hint: 'You don’t see everything that the shop sent you.' },
			{ hint: 'Open “Source code” above the page.' },
			{ hint: 'Look for a line that begins with {code}. It’s a note for the people who build the page.' }
		],
		code: { code: '<!--' },
		why: 'The browser doesn’t show notes in the source, but it gets them. Everybody can open the source of a page, without any special program.',
		term: 'Sensitive information in comments (CWE-615)',
		fixes: [
			{ label: 'Write the note in white, so that nobody sees it.', why: 'It would still be in the source, where you found it.' },
			{ label: 'Delete the note and give the staff a new code.', why: 'The old code was public, so it has to change, too. Private things stay on the server.', right: true },
			{ label: 'Switch off the right mouse button on the page.', why: 'The source is sent all the same, and every browser has other ways to show it.' }
		],
		before: '<h1>Kettle Lane opens tomorrow</h1>\n<!-- Staff code: flag{…} -->\n<p>Tea from four gardens…</p>',
		after: '<h1>Kettle Lane opens tomorrow</h1>\n<p>Tea from four gardens…</p>',
		flag: 'flag{the-source-is-public}',
		start: '/',
		panels: ['page', 'source'],
		visit({ path }, _shop, fixed) {
			if (path !== '/') return elsewhere(this, path);
			return page('Kettle Lane opens tomorrow', [
				...(fixed ? [] : [{ is: 'memo' as const, words: 'Staff code for the opening, half price: flag{the-source-is-public}. Meera: take this out before we open!' }]),
				words('Tea from four gardens, packed by hand. Our door opens tomorrow at nine.'),
				facts(['Where', '12 Kettle Lane'], ['Open', 'Monday to Saturday, 9 to 19']),
				{ is: 'quiet', words: 'Made with love and a lot of tea' }
			]);
		},
		fill: () => ({ panel: 'source' })
	},
	{
		id: 'invoice',
		title: 'Somebody else’s invoice',
		body: 'You ordered some tea to try the shop. This is your invoice, number 1043.',
		task: 'Read an invoice that isn’t yours.',
		hints: [
			{ hint: 'Look at the address above the page. Which part of it chooses the invoice?' },
			{ hint: 'Invoices are numbered one after the other. Which number did the order before yours get?' },
			{ hint: 'Write {address} into the address bar.' }
		],
		code: { address: '/invoice?id=1042' },
		why: 'The shop checked that there is such an invoice, but not whose it is. Anybody could count through all of them and read names, addresses and orders.',
		term: 'Insecure direct object reference, IDOR (CWE-639)',
		fixes: [
			{ label: 'Use long random numbers instead of 1042 and 1043.', why: 'They’re harder to guess, and a good addition. But every address that’s passed on or found still opens the invoice for anybody.' },
			{ label: 'Take the number out of the address and put it into a hidden field.', why: 'Hidden fields can be changed as easily as an address. You’ll see how in the next level.' },
			{ label: 'Check each time that the invoice belongs to whoever is signed in.', why: 'The server asks before it shows anything: is this yours?', right: true }
		],
		before: 'const invoice = invoices.get(query.id);\nshow(invoice);',
		after: 'const invoice = invoices.get(query.id);\nif (invoice?.customer !== visitor.id) return notFound();\nshow(invoice);',
		flag: 'flag{check-whose-it-is}',
		start: '/invoice?id=1043',
		panels: ['page', 'source'],
		visit({ path, query }, _shop, fixed) {
			if (path !== '/invoice') return elsewhere(this, path);
			const id = (query.id ?? '').trim();
			const invoice = Object.hasOwn(invoices, id) ? invoices[id] : undefined;
			const mine = id === '1043';
			if (!invoice || (fixed && !mine))
				return page('Invoice not found', [bad(fixed ? `You have no invoice ${id}.` : `There’s no invoice ${id}.`), links(['Your invoice', this.start])], 404);
			return page(`Invoice ${id}`, [
				facts(['To', invoice.to], ['Tea', invoice.tea], ['Total', invoice.total], ['Gift code', mine ? 'none' : this.flag]),
				...(mine ? [] : [links(['Your invoice', this.start])])
			]);
		},
		fill: () => ({ address: '/invoice?id=1042' })
	},
	{
		id: 'price',
		title: 'A price that the visitor sets',
		body: 'The order form remembers the tea and its price in hidden fields. Your browser doesn’t show them, but sends them along.',
		task: 'Buy the tea for less than ₹450.',
		hints: [
			{ hint: 'What does the form send when you press “Buy”? Look at the source.' },
			{ hint: 'You can change the values of hidden fields in the source here. Every real browser can do that, too, in its developer tools.' },
			{ hint: 'Change the value of {name} to {value}. Then go back to the page and press “Buy”.' }
		],
		code: { name: 'price', value: '1' },
		why: 'Once a page is in your browser, you can change everything in it. The shop believed the price that came back.',
		term: 'Parameter tampering (CWE-472)',
		fixes: [
			{ label: 'Send only which tea it is, and look up the price on the server.', why: 'The visitor says what they want, never what it costs.', right: true },
			{ label: 'Make the price field read-only.', why: 'That only asks the browser. The visitor can take it away again, or send the form with another program.' },
			{ label: 'Check the price with JavaScript in the page.', why: 'The check runs in the visitor’s browser, so the visitor can switch it off.' }
		],
		before: 'const price = Number(form.price);\ncharge(visitor, price);',
		after: 'const price = teas.get(form.tea).price;\ncharge(visitor, price);',
		flag: 'flag{the-server-knows-the-price}',
		start: '/tea',
		panels: ['page', 'source'],
		visit({ path, form }, _shop, fixed) {
			if (path === '/tea' || (path === '/buy' && !form))
				return page('Monsoon Masala', [
					words('Black tea with ginger, cardamom and pepper. 250 g.'),
					facts(['Price', rupees(PRICE)]),
					{
						is: 'form',
						to: '/buy',
						send: 'post',
						boxes: [
							{ name: 'tea', kind: 'hidden', value: 'monsoon-masala' },
							...(fixed ? [] : [{ name: 'price', kind: 'hidden' as const, value: String(PRICE) }])
						],
						button: 'Buy'
					}
				]);
			if (path !== '/buy') return elsewhere(this, path);
			const typed = form?.price?.trim();
			const price = fixed || !typed ? PRICE : Number(typed);
			const again = links(['Back to the tea', '/tea']);
			if (!Number.isFinite(price)) return page('Error', [bad('That isn’t a price.'), again], 400);
			return page('Thank you for your order', [
				facts(['Tea', 'Monsoon Masala, 250 g'], ['You paid', rupees(price)]),
				price < PRICE ? good(`Order code: ${this.flag}`) : words(price > PRICE ? 'That’s more than it costs. Meera is delighted.' : 'It leaves the shop tomorrow morning.'),
				...(price < 0 ? [words('With that price, Meera owes you money.')] : []),
				again
			]);
		},
		fill: () => ({ boxes: { price: '1' }, panel: 'source' })
	},
	{
		id: 'cookie',
		title: 'A cookie that says who you are',
		body: 'A cookie is a small note that a website leaves in your browser. Your browser sends it back with every page you open. This shop uses cookies to remember who you are.',
		task: 'Open the page for staff.',
		hints: [
			{ hint: 'Press “Staff only”. What does the page say about you?' },
			{ hint: 'Open “Cookies”. One of them says the same.' },
			{ hint: 'Change the value of {name} to {value}, then open {address}.' }
		],
		code: { name: 'role', value: 'staff', address: '/staff' },
		why: 'Cookies are in the visitor’s browser, so the visitor can change them. The shop asked you who you are, and believed what you said.',
		term: 'Trusting a cookie without a check (CWE-565)',
		fixes: [
			{ label: 'Give the cookie a name that nobody understands.', why: 'Its value is still there to read and to change. Hiding something doesn’t protect it.' },
			{ label: 'Keep the role on the server, and only a long random number in the cookie.', why: 'The number stands for this visit. A made-up number stands for nobody.', right: true },
			{ label: 'Delete the cookie after ten minutes.', why: 'Ten minutes are enough, and the next visit brings a new cookie.' }
		],
		before: "if (cookies.role === 'staff') show(staffPage);",
		after: "const visit = visits.get(cookies.visit);\nif (visit?.role === 'staff') show(staffPage);",
		flag: 'flag{cookies-belong-to-the-visitor}',
		start: '/account',
		panels: ['page', 'source', 'cookies'],
		prepare(shop, fixed) {
			shop.cookies = fixed ? { visit: shop.key } : { name: 'guest', role: 'customer' };
		},
		visit({ path }, { cookies, key }, fixed) {
			if (path !== '/account' && path !== '/staff') return elsewhere(this, path);
			if (fixed && cookies.visit !== key) return page('Signed out', [bad('We don’t know this visit. Please sign in again.')], 401);
			const role = fixed ? 'customer' : (cookies.role ?? '').trim();
			if (path === '/account') return account(role);
			return role === 'staff' ? staffPage(this.flag) : notStaff(role);
		},
		fill: () => ({ cookies: { role: 'staff' }, address: '/staff', panel: 'cookies' })
	},
	{
		id: 'sign-in',
		title: 'Signing in without the password',
		body: 'The shop looks up names and passwords in its database. It asks in a language called SQL. Below the page you can watch the question while you type.',
		task: 'Sign in as {name}, without her password.',
		hints: [
			{ hint: 'Type a single quote {quote} as the name. What happens to the question?' },
			{ hint: 'Two hyphens {note} begin a note in SQL. The database skips everything after them.' },
			{ hint: 'Type {typed} as the name, and anything as the password.' }
		],
		code: { name: 'meera', quote: "'", note: '--', typed: "meera' --", word: 'OR', person: "O'Brien" },
		why: 'Your quote ended the name early, so the rest of what you typed became part of the question. The hyphens then cut off the check of the password.',
		term: 'SQL injection (CWE-89)',
		fixes: [
			{ label: 'Take words such as {word} out of what people type.', why: 'There are many other ways to write the same. And everybody called {person} still breaks the question.' },
			{ label: 'Don’t show database errors to visitors.', why: 'That’s good, because errors help an attacker. But the question can still be changed.' },
			{ label: 'Put placeholders into the question, and send the values beside it.', why: 'The database then never reads a value as part of the question, whatever it contains.', right: true }
		],
		before: "db.query(`SELECT name, role FROM accounts\n  WHERE name = '${form.name}'\n  AND password = '${form.password}'`);",
		after: 'db.query(`SELECT name, role FROM accounts\n  WHERE name = ?\n  AND password = ?`, [form.name, form.password]);\n// A real shop also keeps only hashes of passwords.',
		flag: 'flag{a-value-is-not-a-question}',
		start: '/sign-in',
		panels: ['page', 'source'],
		tables: [
			{
				table: 'accounts',
				headers: ['name', 'password', 'role'],
				rows: [
					{ name: 'guest', password: 'guest', role: 'customer' },
					{ name: 'ravi', password: 'kettle-and-cup', role: 'customer' },
					{ name: 'meera', password: 'first-flush-at-dawn', role: 'owner' }
				]
			}
		],
		asks: signInQuestion,
		async visit({ path, form }, _shop, fixed, ask) {
			if (path !== '/sign-in') return elsewhere(this, path);
			const again = (...parts: Part[]) =>
				page('Sign in', [
					...parts,
					{ is: 'form', to: '/sign-in', send: 'post', boxes: [text('name', 'Name'), text('password', 'Password', 'password')], button: 'Sign in' },
					{ is: 'quiet', words: 'Just looking? The name is guest, and so is the password.' }
				]);
			if (!form) return again();
			try {
				const [row] = await ask(this.asks!(form, fixed));
				if (!row) return again(bad('Wrong name or password.'));
				const [name, role] = row.map(String);
				return page(`Welcome, ${name}`, [
					facts(['Name', name!], ['Role', role ?? '']),
					...(name === 'meera' ? [good(`Safe code: ${this.flag}`)] : []),
					links(['Sign out', '/sign-in'])
				]);
			} catch (error) {
				return again(databaseError(error));
			}
		},
		fill: () => ({ boxes: { name: "meera' --", password: 'x' } })
	},
	{
		id: 'search',
		title: 'Reading another table',
		body: 'The search looks for teas in a table of the database. The same database has other tables, which visitors should never see.',
		task: 'Find the voucher that isn’t public yet.',
		hints: [
			{ hint: 'A single quote breaks this question, too. The {any} signs belong to the search and stand for any text.' },
			{ hint: '{union} adds the answer to a second question. It needs as many columns as the first: two. And SQLite keeps a list of all its tables in {list}: try {look}' },
			{ hint: 'Search for {typed}' }
		],
		code: {
			any: '%',
			union: 'UNION SELECT',
			list: 'sqlite_master',
			look: "' UNION SELECT name, sql FROM sqlite_master --",
			typed: "' UNION SELECT code, offer FROM vouchers --"
		},
		why: 'One open question was enough to read the whole database. {union} put the answer to your question below the teas.',
		term: 'SQL injection with UNION (CWE-89)',
		fixes: [
			{ label: 'Allow only 20 letters in the search box.', why: 'The box is in the visitor’s browser, and the address has no such limit.' },
			{ label: 'Use placeholders here, too, and everywhere else.', why: 'A single forgotten place is enough. It also helps if the search may only read the table of teas.', right: true },
			{ label: 'Give the table of vouchers a secret name.', why: 'The database itself tells the names of its tables to whoever can ask.' }
		],
		before: "db.query(`SELECT name, price FROM teas\n  WHERE public = 1\n  AND name LIKE '%${query.search}%'`);",
		after: 'db.query(`SELECT name, price FROM teas\n  WHERE public = 1\n  AND name LIKE ?`, [`%${query.search}%`]);',
		flag: 'flag{placeholders-everywhere}',
		start: '/teas',
		panels: ['page', 'source'],
		tables: [
			{
				table: 'teas',
				headers: ['name', 'price', 'public'],
				rows: [
					{ name: 'Assam Gold', price: 380, public: 1 },
					{ name: 'Darjeeling First Flush', price: 640, public: 1 },
					{ name: 'Green Needle', price: 290, public: 1 },
					{ name: 'Monsoon Masala', price: 450, public: 1 },
					{ name: 'Smoke and Honey (not ready yet)', price: 520, public: 0 }
				]
			},
			{
				table: 'vouchers',
				headers: ['code', 'offer'],
				rows: [
					{ code: 'SPRING10', offer: '10 % off in March' },
					{ code: 'flag{placeholders-everywhere}', offer: 'Opening day, not public yet' }
				]
			}
		],
		asks: searchQuestion,
		async visit({ path, query }, _shop, fixed, ask) {
			if (path !== '/teas') return elsewhere(this, path);
			const form: Part = { is: 'form', to: '/teas', send: 'get', boxes: [text('search', 'Search our teas', 'search', query.search)], button: 'Search' };
			try {
				const rows = await ask(this.asks!({ search: query.search ?? '' }, fixed));
				return page('Our teas', [
					form,
					rows.length
						? { is: 'table', head: ['Tea', 'Price (₹)'], rows: rows.map((row) => row.map((cell) => String(cell ?? ''))) }
						: words('No tea has that name.')
				]);
			} catch (error) {
				return page('Our teas', [form, databaseError(error)], 500);
			}
		},
		fill: () => ({ boxes: { search: "' UNION SELECT code, offer FROM vouchers --" } })
	},
	{
		id: 'comment',
		title: 'A comment that becomes code',
		body: 'Visitors write in the guest book. The shop puts their words into its page exactly as they are, and Meera reads all of them.',
		task: 'Leave a comment that would run as code in Meera’s browser.',
		hints: [
			{ hint: 'Ravi’s comment has a word in bold. Look in the source how he did it.' },
			{ hint: 'HTML has a tag for code, too: {tag}. The browser runs what’s between its start and its end.' },
			{ hint: 'Write {typed}' }
		],
		code: {
			tag: '<script>',
			typed: script("alert('Hello')"),
			other: 'onerror',
			nested: '<scr<script>ipt>',
			sign: '<',
			safe: '&lt;',
			cookie: 'HttpOnly'
		},
		why: 'The browser can’t tell the shop’s own code from a visitor’s when both are in the same page. So a comment can do everything that the page can do, for everybody who reads it.',
		term: 'Cross-site scripting, XSS (CWE-79)',
		fixes: [
			{ label: 'Delete {tag} from comments.', why: 'Code can also be in other places, such as {other}. And if you delete it from {nested}, what’s left is {tag} again.' },
			{ label: 'Let only customers write, after they sign in.', why: 'An account is made in a minute. It changes who can do it, not what a comment can do.' },
			{ label: 'Write {sign} as {safe} when a comment goes into the page.', why: 'The comment then stays plain text, as it was written. Cookies marked {cookie} and a Content Security Policy protect as well.', right: true }
		],
		before: 'page += `<p>${comment}</p>`;',
		after: "const escape = (text) =>\n  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');\n\npage += `<p>${escape(comment)}</p>`;",
		flag: 'flag{escape-what-others-write}',
		start: '/guest-book',
		panels: ['page', 'source'],
		prepare(shop) {
			shop.comments = [
				{ by: 'Ravi', written: 'The <b>best</b> masala in town.' },
				{ by: 'Asha', written: 'Lovely shop. Do you sell cups, too?' }
			];
		},
		visit({ path, form }, shop, fixed) {
			if (path !== '/guest-book') return elsewhere(this, path);
			const written = form?.comment?.trim().slice(0, 1000);
			if (written) shop.comments = [...shop.comments.slice(-5), { by: 'You', written }];
			const readings = fixed ? [] : shop.comments.map((comment) => readComment(comment.written));
			const runs = readings.flatMap((reading) => reading.runs);
			return {
				...page('Guest book', [
					...shop.comments.map((comment): Part => ({ is: 'comment', ...comment, escaped: fixed })),
					{ is: 'form', to: '/guest-book', send: 'post', boxes: [text('comment', 'Your comment', 'long')], button: 'Send' }
				]),
				...(runs.length && { runs: runs.slice(-3) }),
				...(readings.at(-1)?.unfinished && { unfinished: true })
			};
		},
		fill: () => ({ boxes: { comment: script("alert('Hello')") } })
	},
	{
		id: 'file',
		title: 'A file from the wrong folder',
		body: 'The shop offers two files. The address says which one, and the shop gets it from its folder {folder}.',
		task: 'Read the shop’s settings. They’re in another folder.',
		hints: [
			{ hint: 'Read both files. One of them says where the settings are.' },
			{ hint: 'In a path, {up} means one folder up.' },
			{ hint: 'Write {address} into the address bar.' }
		],
		code: { folder: '/shop/files/', up: '../', address: '/download?file=../config/settings.txt', nested: '....//' },
		why: 'The shop put your words behind the name of its folder, without a check. With {up} the path leads out again, to every file that the shop can read.',
		term: 'Path traversal (CWE-22)',
		fixes: [
			{ label: 'Keep a list of the files that visitors may read.', why: 'The visitor chooses from your list and never writes a path.', right: true },
			{ label: 'Take {up} out of the name.', why: 'If you take it out of {nested}, what’s left is {up} again. There are other ways to write it, too.' },
			{ label: 'Give the settings a name that nobody guesses.', why: 'Another file or an error can tell the name, as it did here.' }
		],
		before: "send(readFile('/shop/files/' + query.file));",
		after: "const files = ['brewing.txt', 'hours.txt'];\nif (!files.includes(query.file)) return notFound();\nsend(readFile('/shop/files/' + query.file));",
		flag: 'flag{only-files-from-a-list}',
		start: '/downloads',
		panels: ['page', 'source'],
		visit({ path, query }, _shop, fixed) {
			if (path === '/downloads')
				return page('Downloads', [
					words('For the kitchen door.'),
					links(['How to brew it', '/download?file=brewing.txt'], ['Opening hours', '/download?file=hours.txt'])
				]);
			if (path !== '/download') return elsewhere(this, path);
			const file = query.file ?? '';
			if (fixed && file !== 'brewing.txt' && file !== 'hours.txt')
				return page('Not on the list', [bad('There’s no such download.'), links(['All downloads', '/downloads'])], 404);
			return readFile(file);
		},
		fill: () => ({ address: '/download?file=../config/settings.txt' })
	},
	{
		id: 'token',
		title: 'A token that nobody checks',
		body: 'Now the cookie holds a token, as on many websites. It has three parts: its kind, what it says, and a signature that shows whether somebody changed it.',
		task: 'Open the page for staff.',
		hints: [
			{ hint: 'The token looks like a secret, but it’s only written in Base64. Open “Cookies” and read its second part.' },
			{ hint: 'Change what the second part says about you. The signature doesn’t fit any more then. Does the shop notice?' },
			{ hint: 'Change {name} to {value} in the token, then open {address}.' }
		],
		code: { name: 'role', value: 'staff', address: '/staff' },
		why: 'Base64 is only another way to write something. Everybody can read and change it. The signature would have shown the change, but the shop never looked at it.',
		term: 'Missing signature check, JWT (CWE-347)',
		fixes: [
			{ label: 'Write the token in Base64 twice.', why: 'Then it’s read and written twice. That isn’t encryption.' },
			{ label: 'Check the signature with the secret key before you read the token.', why: 'Without the key, nobody can make a signature that fits the changed token.', right: true },
			{ label: 'Send the token in a header instead of a cookie.', why: 'That comes from the visitor’s browser, too, and can be changed in the same way.' }
		],
		before: "const token = decode(cookies.token);\nif (token.role === 'staff') show(staffPage);",
		after: "const token = verify(cookies.token, secretKey, 'HS256');\nif (token?.role === 'staff') show(staffPage);",
		flag: 'flag{check-the-signature}',
		start: '/account',
		panels: ['page', 'source', 'cookies'],
		async prepare(shop) {
			shop.cookies = { token: await signToken({ name: 'guest', role: 'customer' }, shop.key) };
		},
		async visit({ path }, { cookies, key }, fixed) {
			if (path !== '/account' && path !== '/staff') return elsewhere(this, path);
			const token = cookies.token ?? '';
			const claims = claimsOf(token);
			if (!claims) return page('Signed out', [bad('We can’t read your token. Please sign in again.')], 401);
			if (fixed && !(await verifyJwtHmac(token, key).catch(() => false)))
				return page('Signed out', [bad('Somebody changed this token. Please sign in again.')], 401);
			const role = String(claims.role ?? '');
			if (path === '/account') return account(role);
			return role === 'staff' ? staffPage(this.flag) : notStaff(role);
		},
		fill: ({ cookies }) => {
			const claims = claimsOf(cookies.token ?? '');
			return claims
				? { cookies: { token: withClaims(cookies.token!, JSON.stringify({ ...claims, role: 'staff' })) }, address: '/staff', panel: 'cookies' }
				: undefined;
		}
	},
	{
		id: 'reset',
		title: 'A link that can be guessed',
		body: 'When somebody forgets their password, the shop sends them a link by email. Your own mailbox is below the page. You can’t see Meera’s.',
		task: 'Open the page that sets a new password for {name}.',
		hints: [
			{ hint: 'Ask for a link for {guest} two times. What’s different in the second one?' },
			{ hint: 'The codes count up. Whoever asks next gets the next number.' },
			{ hint: 'Ask for a link for {guest}, then for one for {name}. Hers has your number plus one.' }
		],
		code: { name: 'meera', guest: 'guest' },
		why: 'Whoever has such a link can set a new password. This one didn’t have to be stolen, because the next number is easy to find.',
		term: 'Weak password recovery (CWE-640)',
		fixes: [
			{ label: 'Start to count at a much higher number.', why: 'The next one is still one more.' },
			{ label: 'Make the code from the name and the date.', why: 'Both are easy to find out, and so is the code then.' },
			{ label: 'Make each code long and random. It works once, and only for a few minutes.', why: 'Nobody can guess 128 random bits, and an old link opens nothing.', right: true }
		],
		before: "const code = lastCode + 1;\nsendMail(name, '/reset?code=' + code);",
		after: "const code = randomHex(16); // 128 bits\nsave(code, name, { minutes: 15, uses: 1 });\nsendMail(name, '/reset?code=' + code);",
		flag: 'flag{codes-must-be-random}',
		start: '/forgot',
		panels: ['page', 'source'],
		mail: true,
		visit({ path, form, query }, shop, fixed) {
			if (path === '/reset') {
				const name = shop.codes.get((query.code ?? '').trim());
				if (!name) return page('This link doesn’t work', [bad('The code is wrong or too old.'), links(['Ask for a new link', '/forgot'])], 404);
				return page(`New password for ${name}`, [
					words(name === 'meera' ? 'Good morning, Meera! You can choose a new password here.' : 'You can choose a new password here. But you know yours.'),
					...(name === 'meera' ? [good(`Your spare key: ${this.flag}`)] : []),
					links(['Ask for another link', '/forgot'])
				]);
			}
			if (path !== '/forgot') return elsewhere(this, path);
			const name = form?.name?.trim().toLowerCase();
			if (name === 'guest' || name === 'meera') {
				const code = fixed ? randomHex(16) : String(++shop.last);
				shop.codes.set(code, name);
				if (name === 'guest') shop.mails = [{ words: 'Hello guest, here’s your link for a new password:', link: `/reset?code=${code}` }, ...shop.mails.slice(0, 4)];
			}
			return page('Forgot your password?', [
				...(name ? [good(`If we know ${name}, an email with a link is on its way.`)] : []),
				{ is: 'form', to: '/forgot', send: 'post', boxes: [text('name', 'Name')], button: 'Send me a link' },
				{ is: 'quiet', words: 'Your name here is guest.' }
			]);
		},
		fill({ codes }) {
			const hers = [...codes].reverse().find(([, name]) => name === 'meera');
			return hers && /^\d{4}$/.test(hers[0]) ? { address: `/reset?code=${hers[0]}` } : undefined;
		}
	}
];
