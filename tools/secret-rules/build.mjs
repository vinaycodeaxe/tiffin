#!/usr/bin/env node
// Writes packages/tools/src/security/leaks/rules.json, the key formats that the Secret scanner knows. They come from
// Betterleaks (MIT), which continues Gitleaks. Run it again for a newer version, after changing the two lines below:
//
//   curl -LO https://github.com/betterleaks/betterleaks/raw/v<version>/config/betterleaks.toml
//   node tools/secret-rules/build.mjs betterleaks.toml
//
// Its expressions are written for RE2, where (?i) can stand anywhere. Safari doesn't know that yet, so letters are
// written out in both cases there. What only makes sense there is left out: checks over the network, public IDs, and the
// three general rules, for which the scanner has its own code (general.ts).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const VERSION = '2.0.3';
const SHA256 = '6c675adc3afd513c';

/** What each rule belongs to, by the start of its ID. The longest start counts. */
const SERVICES = {
	'1password': '1Password', abuseipdb: 'AbuseIPDB', adafruit: 'Adafruit', adobe: 'Adobe', age: 'age', aikido: 'Aikido', airtable: 'Airtable', aiven: 'Aiven', algolia: 'Algolia',
	alibaba: 'Alibaba Cloud', amplitude: 'Amplitude', anthropic: 'Anthropic', apify: 'Apify', apollo: 'Apollo', artifactory: 'JFrog Artifactory', asaas: 'Asaas', asana: 'Asana', assemblyai: 'AssemblyAI',
	atlassian: 'Atlassian', auth0: 'Auth0', authress: 'Authress', aws: 'Amazon Web Services', azure: 'Microsoft Azure', beamer: 'Beamer', bitbucket: 'Bitbucket', bitly: 'Bitly', bitrise: 'Bitrise',
	bittrex: 'Bittrex', box: 'Box', brave: 'Brave Search', browserstack: 'BrowserStack', buildkite: 'Buildkite', cal: 'Cal.com', 'canadian-digital-service': 'GC Notify', canva: 'Canva', cartesia: 'Cartesia',
	cerebras: 'Cerebras', cfxre: 'Cfx.re', checkout: 'Checkout.com', circleci: 'CircleCI', cisco: 'Cisco Meraki', civo: 'Civo', clerk: 'Clerk', clickhouse: 'ClickHouse', clickup: 'ClickUp', clojars: 'Clojars',
	cloudflare: 'Cloudflare', cloudinary: 'Cloudinary', cloudsmith: 'Cloudsmith', cockroachlabs: 'CockroachDB', codecov: 'Codecov', cohere: 'Cohere', coinbase: 'Coinbase', composio: 'Composio',
	configcat: 'ConfigCat', confluent: 'Confluent', contentful: 'Contentful', couchbase: 'Couchbase', coveralls: 'Coveralls', crates: 'crates.io', cursor: 'Cursor', cypress: 'Cypress', databento: 'Databento',
	databricks: 'Databricks', datadog: 'Datadog', datagov: 'Data.gov', datastax: 'DataStax', daytona: 'Daytona', deepgram: 'Deepgram', deepseek: 'DeepSeek', 'defined-networking': 'Defined Networking', deno: 'Deno',
	devcycle: 'DevCycle', devin: 'Devin', digitalocean: 'DigitalOcean', discord: 'Discord', disqus: 'Disqus', docker: 'Docker', dockerhub: 'Docker Hub', doppler: 'Doppler', droneci: 'Drone CI', dropbox: 'Dropbox',
	duffel: 'Duffel', dynatrace: 'Dynatrace', e2b: 'E2B', easypost: 'EasyPost', ebay: 'eBay', elastic: 'Elastic', elevenlabs: 'ElevenLabs', endorlabs: 'Endor Labs', etsy: 'Etsy', exoscale: 'Exoscale',
	facebook: 'Facebook', 'fal-': 'fal', fastly: 'Fastly', figma: 'Figma', finicity: 'Finicity', finnhub: 'Finnhub', firecrawl: 'Firecrawl', flickr: 'Flickr', flutterwave: 'Flutterwave', flyio: 'Fly.io',
	frameio: 'Frame.io', freemius: 'Freemius', freshbooks: 'FreshBooks', fullstory: 'Fullstory', gcp: 'Google Cloud', gitea: 'Gitea', github: 'GitHub', gitlab: 'GitLab', gitter: 'Gitter', gocardless: 'GoCardless',
	grafana: 'Grafana', greptile: 'Greptile', groq: 'Groq', gumroad: 'Gumroad', harness: 'Harness', hashicorp: 'HashiCorp Terraform', heroku: 'Heroku', highnote: 'Highnote', honeycomb: 'Honeycomb', hubspot: 'HubSpot',
	huggingface: 'Hugging Face', hunter: 'Hunter', ibm: 'IBM Cloud', influxdb: 'InfluxDB', infomaniak: 'Infomaniak', infracost: 'Infracost', infura: 'Infura', instantly: 'Instantly', intercom: 'Intercom', intra42: '42 Intra',
	ionic: 'Ionic', jina: 'Jina AI', jumpcloud: 'JumpCloud', kagi: 'Kagi', kimi: 'Kimi', klaviyo: 'Klaviyo', kraken: 'Kraken', kucoin: 'KuCoin', labelbox: 'Labelbox', langchain: 'LangSmith', langfuse: 'Langfuse',
	lark: 'Lark', launchdarkly: 'LaunchDarkly', lichess: 'Lichess', lighton: 'LightOn', linear: 'Linear', linkedin: 'LinkedIn', llama: 'LlamaCloud', lob: 'Lob', looker: 'Looker', mailchimp: 'Mailchimp',
	mailersend: 'MailerSend', mailgun: 'Mailgun', mapbox: 'Mapbox', maptiler: 'MapTiler', mattermost: 'Mattermost', maxmind: 'MaxMind', mem0: 'Mem0', mercury: 'Mercury', mergify: 'Mergify', messagebird: 'Bird',
	'microsoft-teams': 'Microsoft Teams', midtrans: 'Midtrans', minimax: 'MiniMax', miro: 'Miro', mistral: 'Mistral', monday: 'monday.com', mongodb: 'MongoDB Atlas', mux: 'Mux', neon: 'Neon', netlify: 'Netlify',
	'new-relic': 'New Relic', ngrok: 'ngrok', notion: 'Notion', npm: 'npm', nuget: 'NuGet', nvidia: 'NVIDIA', 'nx-cloud': 'Nx Cloud', nylas: 'Nylas', nytimes: 'New York Times', octopus: 'Octopus Deploy', okta: 'Okta',
	ollama: 'Ollama', onesignal: 'OneSignal', onfido: 'Onfido', openai: 'OpenAI', openrouter: 'OpenRouter', openshift: 'OpenShift', openweather: 'OpenWeather', opsgenie: 'Opsgenie', ovh: 'OVHcloud', paddle: 'Paddle',
	pagerduty: 'PagerDuty', paypal: 'PayPal', perplexity: 'Perplexity', persona: 'Persona', pinecone: 'Pinecone', pinterest: 'Pinterest', plaid: 'Plaid', planetscale: 'PlanetScale', plivo: 'Plivo', polar: 'Polar',
	polymarket: 'Polymarket', posthog: 'PostHog', postman: 'Postman', postmark: 'Postmark', prefect: 'Prefect', privateai: 'Private AI', proof: 'Proof', pulumi: 'Pulumi', pypi: 'PyPI', rainforest: 'Rainforest', ramp: 'Ramp',
	rapidapi: 'RapidAPI', razorpay: 'Razorpay', readme: 'ReadMe', redirect: 'redirect.pizza', render: 'Render', replicate: 'Replicate', resend: 'Resend', retell: 'Retell AI', rootly: 'Rootly', rubygems: 'RubyGems',
	runpod: 'Runpod', salesforce: 'Salesforce', samsara: 'Samsara', scaleway: 'Scaleway', scalingo: 'Scalingo', scalr: 'Scalr', segment: 'Segment', sendbird: 'Sendbird', sendgrid: 'SendGrid', sendinblue: 'Brevo',
	sentry: 'Sentry', settlemint: 'SettleMint', shippo: 'Shippo', shopify: 'Shopify', sidekiq: 'Sidekiq', slack: 'Slack', snowflake: 'Snowflake', snyk: 'Snyk', sonar: 'SonarQube', sourcegraph: 'Sourcegraph', square: 'Square',
	squarespace: 'Squarespace', sslmate: 'SSLMate', stability: 'Stability AI', stripe: 'Stripe', sumologic: 'Sumo Logic', supabase: 'Supabase', tableau: 'Tableau', tailscale: 'Tailscale', tavily: 'Tavily', telegram: 'Telegram',
	telnyx: 'Telnyx', temporal: 'Temporal', thunderstore: 'Thunderstore', togetherai: 'Together AI', travisci: 'Travis CI', tuist: 'Tuist', tumblr: 'Tumblr', twilio: 'Twilio', twitch: 'Twitch', twitter: 'X (Twitter)',
	typeform: 'Typeform', unkey: 'Unkey', upcloud: 'UpCloud', upstage: 'Upstage', upstash: 'Upstash', 'val-town': 'Val Town', vault: 'HashiCorp Vault', vercel: 'Vercel', virustotal: 'VirusTotal', voyageai: 'Voyage AI',
	vultr: 'Vultr', wakatime: 'WakaTime', weatherstack: 'Weatherstack', weights: 'Weights & Biases', wiz: 'Wiz', woocommerce: 'WooCommerce', workato: 'Workato', workos: 'WorkOS', xai: 'xAI', xendit: 'Xendit', yandex: 'Yandex',
	zai: 'Z.ai', zendesk: 'Zendesk', zhipu: 'Zhipu AI', zoho: 'Zoho', zoom: 'Zoom', zuplo: 'Zuplo'
};

/** Public by design, or an ID that's no use alone. Reporting them would only be noise. */
const PUBLIC = /(?:client|application|project|account|access|auth|key|tenant|organization|app|planetscale|token)-(?:client-)?id(?:-|\.|$)|-id(?:\.\d)?$|identifier|username|-url(?:\.1)?$|-host(?:\.1)?$|-name(?:\.1)?$|public|pub-key|browser-api|cloud-name|polymarket-(?:address|passphrase|api-secret)|mapbox-api-token|maptiler-api-key-url|supabase-project-url|twilio-api-key/;
const KEEP = /^(?:aws-access-token|discord-webhook-url|slack-webhook-url|sidekiq-sensitive-url|supabase-project-api-key|microsoft-teams-webhook|segment-public-api-token|exoscale-api-secret)/;
/** The scanner has its own code for these, or their names fit too much without the second value that Betterleaks looks for. */
const OWN = /^(?:generic-|jwt|private-key|pkcs12|curl-auth|kubernetes-secret|mongodb-connection|gcp-service|gcp-application|hashicorp-tf-password|nuget-config|aws-secret|aws-amazon-bedrock-api-key-short|github-app-client|github-legacy|alibaba-sts|azure-storage-account-key|temporal|gitlab-incoming-mail-address)/;

// ── A reader for this one file, which a program writes in the same way each time ──

function readRules(text) {
	const rules = [];
	const value = /^(\w+) = (?:'''\n?([\s\S]*?)'''|"((?:[^"\\]|\\.)*)"|\[([^[\]{}]*)\]|(true|false|-?\d+))$/gm;
	for (const part of text.split(/^\[\[rules\]\]$/m).slice(1)) {
		const main = part.split(/^\[\[rules\.\w+\]\]$/m)[0];
		const rule = {};
		for (const [, name, long, quoted, list, plain] of main.matchAll(value)) rule[name] = long ?? (quoted !== undefined ? JSON.parse(`"${quoted}"`) : list !== undefined ? [...list.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([text]) => JSON.parse(text)) : JSON.parse(plain));
		rules.push(rule);
	}
	return rules;
}

// ── RE2 to JavaScript ──

const CLASSES = { '[:alnum:]': 'A-Za-z0-9', '[:alpha:]': 'A-Za-z', '[:digit:]': '0-9', '[:space:]': '\\s', '[:xdigit:]': 'A-Fa-f0-9' };
const swap = (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase());

/** Takes an expression apart into pieces of text that are either as they are, or letters that stand for both cases. */
function translate(source, flag = true) {
	const out = [];
	let at = 0;
	const literal = (c, both) => out.push(/[A-Za-z]/.test(c) ? { c, both } : c);
	function charClass(both) {
		let inside = '[';
		at++;
		if (source[at] === '^') inside += source[at++];
		const ranges = [];
		for (let first = true; source[at] !== ']' || first; first = false) {
			const posix = /^\[:\w+:\]/.exec(source.slice(at));
			if (posix) {
				ranges.push(CLASSES[posix[0]]);
				at += posix[0].length;
				continue;
			}
			const one = () => {
				const c = source[at] === '\\' ? source.slice(at, at + (source[at + 1] === 'x' ? 4 : 2)) : source[at];
				at += c.length;
				return c === '[' ? '\\[' : c;
			};
			const from = one();
			if (source[at] === '-' && source[at + 1] !== ']') {
				at++;
				ranges.push(`${from}-${one()}`);
			} else ranges.push(from);
		}
		at++;
		const other = both ? ranges.filter((r) => /^[A-Za-z](?:-[A-Za-z])?$/.test(r)).map((r) => r.replace(/[A-Za-z]/g, swap)).filter((r) => !ranges.includes(r)) : [];
		out.push({ plain: `${inside}${ranges.join('')}]`, wide: `${inside}${ranges.join('')}${other.join('')}]`, both, letters: ranges.some((r) => /^[A-Za-z]/.test(r)) });
	}
	function group(flags) {
		let { i, s, m } = flags;
		while (at < source.length && source[at] !== ')') {
			const c = source[at];
			if (c === '[') charClass(i);
			else if (c === '\\') {
				const code = source.slice(at, at + (source[at + 1] === 'x' ? 4 : 2));
				at += code.length;
				out.push(code === '\\z' ? '$' : code === '\\_' ? '_' : code);
			} else if (c === '(') {
				at++;
				const head = /^\?(?:P<(\w+)>|(-?[ism]+(?:-[ism]+)?)([:)])|:)/.exec(source.slice(at));
				at += head?.[0].length ?? 0;
				let inner = { i, s, m };
				if (head?.[2]) {
					const [on, off = ''] = head[2].split('-');
					for (const f of on) inner[f] = true;
					for (const f of off) inner[f] = false;
					if (head[3] === ')') {
						({ i, s, m } = inner);
						continue;
					}
				}
				out.push(head && !head[1] ? '(?:' : '(');
				group(inner);
				at++;
				out.push(')');
			} else {
				at++;
				const open = c === '{' && /^(\d+),\}/.exec(source.slice(at));
				// RE2 never takes longer for a pattern without an end. Here it would, so each gets one.
				if (c === '+' || c === '*') out.push(c === '+' ? '{1,500}' : '{0,500}');
				else if (open) {
					out.push(`{${open[1]},3000}`);
					at += open[0].length;
				} else if (c === '.') out.push(s ? '[\\s\\S]' : '.');
				else if (c === '^') out.push(m ? '(?:^|(?<=\\n))' : c);
				else if (c === '$') out.push(m ? '(?=\\n|$)' : c);
				else literal(c, i);
			}
		}
	}
	group({ i: false, s: false, m: false });
	if (at < source.length) throw new Error(`Unbalanced: ${source}`);
	const lettered = out.filter((p) => typeof p === 'object' && (p.c || p.letters));
	const all = flag && lettered.length > 0 && lettered.every((p) => p.both);
	const text = out.map((p) => (typeof p === 'string' ? p : p.c ? (p.both && !all ? `[${p.c}${swap(p.c)}]` : p.c) : p.both && !all ? p.wide : p.plain)).join('');
	return { text, flags: all ? 'i' : '' };
}

// ── The rules ──

const TAIL = '(?:[ \\t\\w.-]{0,20})';
const QUOTES = '[\\s\'"]{0,3}';
const OPERATOR = '(?:=|>|:{1,3}=|\\|\\||:|=>|\\?=|,)[\\x60\'"\\s=]{0,5}';
const END = '(?:\\\\?[\'"\\x60]|[\\s;)]|\\\\[nr]|$)';

function service(id) {
	const found = Object.keys(SERVICES).filter((s) => id.startsWith(s)).sort((a, b) => b.length - a.length)[0];
	if (!found) throw new Error(`No name for ${id}`);
	return SERVICES[found];
}
const entropyOf = (filter = '') => Number(/entropy\(finding\["secret"\]\) <=? ([\d.]+)/.exec(filter)?.[1] ?? 0);
/** A short number for a text. Examples from documentation look real to other scanners, so only their numbers are kept. */
const hash = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const examples = new Set();
/** What a value must not be, or must be, when that's a simple list. */
function conditions(filter = '') {
	const lists = { not: [], must: [] };
	for (const [, no, list] of filter.matchAll(/(!?)matchesAny\(finding\["secret"\], \[([\s\S]*?)\]\)/g))
		for (const [, tick, quoted] of list.matchAll(/`([^`]*)`|"((?:[^"\\]|\\.)*)"/g)) {
			const text = tick ?? JSON.parse(`"${quoted}"`);
			if (!no && /^[\w-]{24,}$/.test(text)) examples.add(hash(text));
			else lists[no ? 'must' : 'not'].push(text);
		}
	return lists;
}

/** A name and then a value: "(?i)(?:adafruit)… = …([a-z0-9]{32})…". */
function named(rule) {
	const { regex } = rule;
	const whole = regex.startsWith('(?i)');
	let rest = whole ? regex.slice(4) : regex;
	if (!rest.endsWith(`)${END}`)) return null;
	rest = rest.slice(0, -END.length);
	const provider = rest.startsWith('(?:(?i:');
	const value = valueOf(rest);
	if (value === null) return null;
	if (provider) {
		const names = /^\(\?:\(\?i:((?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|[^()])*?)\(\?:\[ \\t\\w\.-\]\{0,20\}\)/.exec(rest)?.[1];
		const fields = names ?? /\(\?:\\b\|_\|.*?\)(\(\?:[\w|\\-]+\)\[ :_\.-\]\?\(\?:.*?\))\[ \\t\]\{0,20\}/.exec(rest)?.[1];
		return fields ? { names: fields, value, whole } : null;
	}
	const head = rest.slice(0, rest.length - value.length - 2);
	for (const [start, stop] of [['(?i:', `${TAIL}${QUOTES})${OPERATOR}`], ['\\b(?i:', `${TAIL}${QUOTES})${OPERATOR}`], ['', `${TAIL}${QUOTES}${OPERATOR}`]])
		if (head.startsWith(start) && head.endsWith(stop)) return { names: head.slice(start.length, -stop.length), value, whole };
	return null;
}
/** The last group, which holds the value. */
function valueOf(rest) {
	let depth = 0;
	for (let i = rest.length - 1; i >= 0; i--) {
		if (rest[i - 1] === '\\' && rest[i - 2] !== '\\') continue;
		if (rest[i] === ')' && !inClass(rest, i)) depth++;
		if (rest[i] === '(' && !inClass(rest, i) && --depth === 0) return rest[i + 1] === '?' ? null : rest.slice(i + 1, -1);
	}
	return null;
}
const inClass = (text, at) => {
	for (let i = at - 1; i >= 0; i--) {
		if (text[i] === ']' && text[i - 1] !== '\\') return false;
		if (text[i] === '[' && text[i - 1] !== '\\') return true;
	}
	return false;
};

/** Whether each word for the quick search is where the format starts, so that it can be tried in that place only. */
function startsWith(text, words) {
	const rest = text.replace(/^(?:\\b|\((?:\?:)?)+/, '');
	const starts = [];
	// The start of each alternative, up to the first sign that's more than a letter.
	for (const part of rest.split('|')) starts.push(part.replace(/^(?:\((?:\?:)?)+/, '').replace(/\[([A-Za-z])[A-Za-z]\]/g, '$1').replace(/\\(?=[^\w])/g, '').toLowerCase());
	return words.every((w) => starts.some((s) => s.startsWith(w))) && (words.length > 1 || rest.toLowerCase().replace(/\[([a-z])[a-z]\]/g, '$1').replace(/\\(?=[^\w])/g, '').startsWith(words[0]));
}

const source = readFileSync(process.argv[2] ?? 'betterleaks.toml', 'utf8');
const digest = createHash('sha256').update(source).digest('hex');
if (!digest.startsWith(SHA256)) console.warn(`This isn't the file of version ${VERSION}: ${digest}`);

const forms = [];
const names = [];
const left = [];
for (const rule of readRules(source)) {
	if (!rule.regex || OWN.test(rule.id) || (!KEEP.test(rule.id) && (rule.skipReport || PUBLIC.test(rule.id)))) {
		left.push(rule.id);
		continue;
	}
	const id = rule.id.replace(/\.\d$/, '');
	const entropy = entropyOf(rule.filter);
	const { not, must } = conditions(rule.filter);
	const extra = { ...(not.length && { not: not.map((r) => translate(r, false).text).join('|') }), ...(must.length && { must: must.map((r) => translate(r, false).text) }) };
	// Betterleaks looks for the ID beside this one. Without it, any "secret" would do.
	if (id === 'alibaba-secret-key') rule.regex = rule.regex.replace('(?:alibaba|aliyun|secret|key)', '(?:alibaba|aliyun)');
	const pair = named(rule);
	if (pair) {
		const value = translate(pair.whole ? `(?i)${pair.value}` : pair.value);
		const title = translate(`(?i)${pair.names.replaceAll('(?-i:[Ss]umo|SUMO)', 'sumo').replaceAll('(?-i:[Mm]eraki|MERAKI)', 'meraki').replaceAll('(?-i:[Oo]kta|OKTA)', 'okta')}`).text;
		const plain = /^\(\?:([\w |\\.-]+)\)$/.exec(title)?.[1].replaceAll('\\', '').split('|');
		names.push({ id, service: service(id), names: title, value: value.text, ...(value.flags && { i: 1 }), entropy, words: plain ?? rule.keywords, ...((plain || startsWith(title, rule.keywords)) && { at: 1 }), ...extra });
		continue;
	}
	// The end is the scanner's own: more signs can follow a key than in Betterleaks, such as & in an address.
	let regex = rule.regex;
	const ends = regex.endsWith(END);
	if (ends) regex = regex.slice(0, -END.length);
	// A sign before or after it isn't part of it. RE2 has no way to say that.
	let before = '';
	let after = ends ? '(?![\\w-]|\\.[A-Za-z])' : '';
	regex = regex
		.replace(/^(\(\?i\))?\(\?:\^\|(\[(?:[^\]\\]|\\.)*\])\)/, (_, flag = '', set) => ((before = set[1] === '^' ? `(?<!${set.replace('[^', '[')})` : `(?<=^|${set})`), flag))
		.replace(/\(\?:(?:(\[(?:[^\]\\]|\\.)*\])\|(?:\$|\\z)|\$\|(\[(?:[^\]\\]|\\.)*\]))\)$/, (_, a, b) => ((after = (a ?? b)[1] === '^' ? `(?!${(a ?? b).replace('[^', '[')})` : `(?=${a ?? b}|$)`), ''));
	const { text, flags } = translate(regex);
	const form = `${before}${text}${after}`;
	forms.push({ id, service: service(id), form, ...(flags && { i: 1 }), entropy, words: rule.keywords, ...(startsWith(text, rule.keywords) && { at: 1 }), ...extra });
}
// scripts/copy-vendor.mjs in apps/web reads the version here, and lists the licence with the others.
const notice = `Key formats from Betterleaks ${VERSION}, changed by tools/secret-rules/build.mjs. MIT License, in apps/web/licenses/notices/betterleaks.`;
const line = (list) => `[\n${list.map((r) => `\t\t${JSON.stringify(r)}`).join(',\n')}\n\t]`;
writeFileSync(new URL('../../packages/tools/src/security/leaks/rules.json', import.meta.url), `{\n\t"notice": ${JSON.stringify(notice)},\n\t"examples": ${JSON.stringify([...examples])},\n\t"forms": ${line(forms)},\n\t"names": ${line(names)}\n}\n`);
console.log(`${forms.length} formats, ${names.length} names with a format, ${new Set([...forms, ...names].map((r) => r.service)).size} services. Left out: ${left.length}`);
if (process.argv.includes('--left')) console.log(left.join(' '));
for (const r of [...forms, ...names]) new RegExp(r.form ?? `(?:${r.names})(?:${r.value})`);
