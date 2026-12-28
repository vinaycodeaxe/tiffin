import { defineTool } from '../lib/util';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const spreadsheets = [XLSX, 'application/vnd.ms-excel', 'application/vnd.ms-excel.sheet.macroEnabled.12', 'application/vnd.ms-excel.sheet.binary.macroEnabled.12', 'application/vnd.oasis.opendocument.spreadsheet', 'text/csv', 'text/tab-separated-values'];
const tabular = ['text/csv', 'text/tab-separated-values', 'application/json', 'application/yaml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];

export const convert = defineTool({
	id: 'data.convert',
	version: 1,
	title: 'Convert data',
	summary: 'CSV ⇄ JSON ⇄ YAML ⇄ Excel, with nested JSON flattened for you.',
	category: 'data',
	keywords: ['csv to json', 'json to csv', 'excel to csv', 'xlsx', 'yaml to json', 'json to yaml', 'tsv', 'spreadsheet'],
	icon: 'arrow-left-right',
	kind: 'transform',
	accepts: tabular,
	produces: tabular,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{
			id: 'to',
			label: 'Convert to',
			type: 'select',
			default: 'json',
			options: [
				{ value: 'json', label: 'JSON' },
				{ value: 'csv', label: 'CSV' },
				{ value: 'tsv', label: 'TSV' },
				{ value: 'yaml', label: 'YAML' },
				{ value: 'xlsx', label: 'Excel (.xlsx)' }
			]
		},
		{ id: 'types', label: 'Detect numbers & booleans', type: 'boolean', default: true, help: 'CSV "42" becomes 42 in JSON.' },
		{ id: 'safeCsv', label: 'Guard against spreadsheet formulas', type: 'boolean', default: true, advanced: true, guard: 'on', help: 'Puts an apostrophe before text that Excel would run as a formula.' },
		{ id: 'allSheets', label: 'All Excel sheets', type: 'boolean', default: false, advanced: true, guard: 'off' }
	],
	seo: {
		title: 'Excel to JSON converter — also CSV and YAML, both ways',
		answer: 'Convert between CSV, JSON, YAML and Excel instantly in your browser — big files stream, nothing is uploaded.',
		steps: ['Drop a CSV, JSON, YAML or XLSX file.', 'Pick the target format.', 'Press “{tool}”.']
	}
});

export const csvClean = defineTool({
	id: 'data.csv-clean',
	version: 1,
	title: 'Clean CSV',
	summary: 'Trim spaces, drop empty and duplicate rows, tidy headers.',
	category: 'data',
	keywords: ['dedupe', 'duplicates', 'trim', 'empty rows', 'clean data', 'normalize headers'],
	icon: 'sparkles',
	kind: 'transform',
	accepts: ['text/csv', 'text/tab-separated-values'],
	produces: ['text/csv'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{ id: 'trim', label: 'Trim spaces', type: 'boolean', default: true },
		{ id: 'dropEmpty', label: 'Remove empty rows', type: 'boolean', default: true },
		{ id: 'dedupe', label: 'Remove duplicate rows', type: 'boolean', default: true },
		{
			id: 'headers',
			label: 'Header style',
			type: 'select',
			default: 'keep',
			options: [
				{ value: 'keep', label: 'Keep as is' },
				{ value: 'snake', label: 'snake_case' },
				{ value: 'camel', label: 'camelCase' }
			]
		},
		{ id: 'drop', label: 'Remove columns', type: 'text', default: '', placeholder: 'e.g. notes, internal_id', advanced: true }
	],
	seo: {
		title: 'Clean a CSV file — remove duplicate and empty rows',
		answer: 'Clean messy CSV exports in one click: trim whitespace, remove blank and duplicate rows, and normalise column names.',
		steps: ['Drop a CSV.', 'Choose the clean-up options.', 'Press “{tool}”.']
	}
});

export const toPdf = defineTool({
	id: 'data.to-pdf',
	version: 1,
	title: 'CSV to PDF',
	summary: 'Print CSV, TSV, JSON or spreadsheet tables as a clean PDF.',
	category: 'data',
	keywords: ['csv to pdf', 'tsv to pdf', 'json to pdf', 'table to pdf', 'print table', 'print csv', 'spreadsheet table to pdf'],
	icon: 'file-spreadsheet',
	kind: 'transform',
	accepts: ['text/csv', 'text/tab-separated-values', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/json'],
	produces: ['application/pdf'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{
			id: 'orientation',
			label: 'Orientation',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Automatic' },
				{ value: 'portrait', label: 'Portrait' },
				{ value: 'landscape', label: 'Landscape' }
			]
		},
		{
			id: 'pageSize',
			label: 'Page size',
			type: 'select',
			default: 'a4',
			options: [
				{ value: 'a4', label: 'A4' },
				{ value: 'letter', label: 'US Letter' }
			]
		},
		{ id: 'fontSize', label: 'Text size', type: 'number', default: 9, min: 6, max: 14, unit: 'pt' },
		{ id: 'title', label: 'Print the file name as a title', type: 'boolean', default: true, advanced: true },
		{ id: 'zebra', label: 'Shade every other row', type: 'boolean', default: true, advanced: true }
	],
	seo: {
		title: 'CSV to PDF converter — also TSV, JSON and Excel tables',
		answer: 'Turn CSV, TSV and JSON tables — or the first sheet of an Excel file — into tidy PDFs: columns sized to their content, long text wrapped, numbers right-aligned, the header row repeated on every page and pages numbered — without uploading your data.',
		steps: ['Drop an .xlsx, .csv or .json file.', 'Pick orientation, page size and text size (Automatic picks landscape for wide tables).', 'Press “{tool}” and save the result.'],
		limits: ['Only the first sheet of an Excel file is printed, without its colours or formulas.', 'The built-in PDF font covers Latin text: ₹ prints as “Rs.”, other scripts as “?”.']
	}
});

export const mergeSheets = defineTool({
	id: 'data.merge-sheets',
	version: 1,
	title: 'Merge spreadsheets',
	summary: 'Combine Excel, ODS and CSV files into one table by column name, or into one workbook.',
	category: 'data',
	keywords: ['merge excel files', 'combine excel files', 'merge csv', 'combine csv files', 'merge sheets', 'combine worksheets', 'join spreadsheets', 'append', 'consolidate', 'stack tables', 'xlsx', 'xls', 'ods'],
	icon: 'table-cells-merge',
	kind: 'studio',
	accepts: spreadsheets,
	produces: [XLSX, 'text/csv'],
	batch: 'none',
	maxFiles: 50,
	env: 'main',
	ui: 'merge-sheets',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Merge Excel, ODS and CSV files into one',
		answer: 'Combine several Excel, ODS or CSV files, or the sheets of one workbook, into a single table by matching column names. Codes keep their leading zeros and long numbers keep every digit.',
		steps: [
			'Choose the files. Tick the sheets to use and check which row holds the headings.',
			'Look at the columns that only some tables have. Keep each one, put it in another column or leave it out.',
			'Check the preview and save one Excel or CSV table, or one workbook with a sheet for each table.'
		],
		limits: [
			'Up to 50 files of 100 MB and 2 million cells in all. On phones and tablets: 40 MB and 500,000 cells.',
			'Copies values, dates and number formats. Formulas are replaced by their last saved results. Colours, charts, merged cells and comments are left behind.',
			'Files protected with a password have to be saved without it first.'
		],
		faq: [
			{ q: 'Do the columns have to be in the same order?', a: 'No. They’re matched by name, wherever they are. “Order ID”, “order_id” and “ORDER-ID” count as one name.' },
			{ q: 'How do I know which file a row came from?', a: 'Keep the source column on. It puts the file name, and the sheet name if a file has several, next to every row.' }
		]
	}
});

export const compareSheets = defineTool({
	id: 'data.compare-sheets',
	version: 1,
	title: 'Compare spreadsheets',
	summary: 'See which rows and cells changed between two versions of an Excel, ODS or CSV table.',
	category: 'data',
	keywords: ['compare excel files', 'excel diff', 'csv diff', 'compare csv files', 'find differences', 'compare two sheets', 'spreadsheet compare', 'reconcile', 'added rows', 'removed rows', 'changed cells'],
	icon: 'file-diff',
	kind: 'studio',
	accepts: spreadsheets,
	produces: [XLSX, 'text/csv'],
	batch: 'none',
	maxFiles: 2,
	env: 'main',
	ui: 'compare-sheets',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Compare two Excel or CSV files and see what changed',
		answer: 'Compare two Excel, ODS or CSV tables row by row. Rows are matched by an ID or by position, so you see what was added, removed and changed even when the order is different.',
		steps: [
			'Choose the older table and the newer one. Two sheets of one workbook work too.',
			'Choose the columns that identify a row, such as an order number, or match rows by position.',
			'Read the changes on the page, or save them as an Excel or CSV report.'
		],
		limits: [
			'Up to 100 MB for each file and 2 million cells in all. On phones and tablets: 40 MB and 500,000 cells.',
			'Compares values, not formulas, colours or comments. Columns are matched by name.',
			'If a key appears more than once in a table, its rows are listed separately. Pairing them would be a guess.'
		],
		faq: [
			{ q: 'Is 1.50 the same as 1.5?', a: 'Yes, unless you turn off “Compare numbers by value”. Codes such as 007 and 7 are always different.' }
		]
	}
});

export const splitSheet = defineTool({
	id: 'data.split-sheet',
	version: 1,
	title: 'Split spreadsheet',
	summary: 'Cut an Excel, ODS or CSV file into several by a column’s values, by rows or by sheet.',
	category: 'data',
	keywords: ['split excel file', 'split csv', 'split excel sheet into multiple files', 'separate sheets', 'one file per sheet', 'split by column value', 'divide rows', 'chunk csv', 'large csv', 'break up spreadsheet'],
	icon: 'table-cells-split',
	kind: 'studio',
	accepts: spreadsheets,
	produces: [XLSX, 'text/csv', 'application/zip'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'split-sheet',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Split an Excel or CSV file into several files',
		answer: 'Make a separate file for each city, customer or month in a column, for every so many rows, or for each sheet. Every file starts with the headings, and all of them come in one ZIP.',
		steps: [
			'Choose a file, then the sheet and the row with the headings.',
			'Split by the values in a column, by a number of rows, or into one file for each sheet.',
			'Check the names and row counts, then save one part or all of them.'
		],
		limits: [
			'Up to 1,000 parts from a file of 100 MB and 2 million cells. On phones and tablets: 40 MB and 500,000 cells.',
			'Values that differ only in spaces, or in capitals if you choose that, go into the same file.',
			'Formulas are replaced by their last saved results. Colours, charts and comments are left behind.'
		]
	}
});

export const sqlite = defineTool({
	id: 'data.sqlite',
	version: 1,
	title: 'SQLite viewer',
	summary: 'Open a .db or .sqlite file to browse, search and query it. The file never changes.',
	category: 'data',
	keywords: ['sqlite', 'db', 'open db file', 'sqlite browser', 'db viewer', 'open sqlite file', 'sqlite to csv', 'database viewer', 'sqlite3', 'view database', 'schema', 'db to excel', 'read-only'],
	icon: 'database-search',
	kind: 'studio',
	accepts: ['application/vnd.sqlite3'],
	produces: ['text/csv', 'application/json'],
	batch: 'none',
	maxFiles: 2,
	env: 'main',
	ui: 'sqlite',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'SQLite viewer: open .db and .sqlite files',
		answer: 'Open a SQLite database without installing anything. See its tables, views, indexes and schema, search the rows, run SELECT queries and save the results as CSV or JSON. The file is only read.',
		steps: [
			'Choose a .db, .sqlite or .sqlite3 file. If there’s a file with the same name and -wal at the end, choose both.',
			'Pick a table to browse its rows. Search looks in every column.',
			'Use the Query tab for a SELECT of your own, then save the rows as CSV or JSON.'
		],
		limits: [
			'Reads the parts it needs straight from the file, so large databases open quickly. One export can be up to 500 MB.',
			'Can’t open encrypted databases, such as SQLCipher files, or ones that store text as UTF-16.',
			'Tables that need an extension SQLite doesn’t come with can’t be read. The others can.'
		],
		faq: [
			{ q: 'Why are the latest changes missing?', a: 'Many apps write new changes to a second file first, with the same name and -wal at the end. Choose it together with the database. If you can’t find it, close the app properly and copy the database again.' },
			{ q: 'How is this different from SQL on files?', a: 'SQL on files turns CSV, JSON and Excel files into tables you can query. This opens a database that already exists.' }
		]
	}
});

export const parquet = defineTool({
	id: 'data.parquet',
	version: 1,
	title: 'Parquet viewer',
	summary: 'See a Parquet file’s schema, row groups and rows, and save them as CSV or JSON.',
	category: 'data',
	keywords: ['open parquet file', 'parquet to csv', 'parquet reader', 'parquet to json', 'parquet schema', 'apache parquet', 'columnar', 'snappy', 'zstd', 'row groups', 'duckdb', 'pandas'],
	icon: 'columns-3',
	kind: 'studio',
	accepts: ['application/vnd.apache.parquet'],
	produces: ['text/csv', 'application/json'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'parquet',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Parquet viewer: open .parquet files and save as CSV',
		answer: 'Look inside a Parquet file without Python or a database: its schema, row groups, compression and rows. Choose the columns you need and save them as CSV or JSON.',
		steps: [
			'Choose a .parquet file.',
			'Look through the rows, or open Schema and Storage to see types, row groups and compression.',
			'Tick the columns to keep and save them as CSV or JSON.'
		],
		limits: [
			'Reads only the parts of the file that hold what you’re looking at. One export can be up to 500 MB.',
			'Opens files compressed with Snappy, Gzip, Zstandard, Brotli or LZ4, and uncompressed ones. Encrypted files can’t be opened.',
			'Decimals, dates, times and 64-bit integers keep every digit. In JSON, integers above 9,007,199,254,740,991 are saved as text.'
		]
	}
});

export const contacts = defineTool({
	id: 'data.contacts',
	version: 1,
	title: 'Contacts converter',
	summary: 'Turn VCF contacts into Excel or CSV and back, and review duplicates.',
	category: 'data',
	keywords: ['contacts', 'vcf to csv', 'vcf to excel', 'csv to vcf', 'excel to vcf', 'vcard converter', 'open vcf file', 'contacts to excel', 'phone contacts', 'google contacts', 'outlook contacts', 'merge duplicate contacts', 'vcard 2.1', 'vcard 3.0', 'vcard 4.0'],
	icon: 'contact-round',
	kind: 'studio',
	accepts: ['text/vcard', ...spreadsheets],
	produces: ['text/vcard', XLSX, 'text/csv'],
	batch: 'none',
	maxFiles: 500,
	env: 'main',
	ui: 'contacts',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'VCF to CSV or Excel, and back',
		answer: 'Turn a phone’s .vcf contacts into an Excel or CSV table, or a table into contacts a phone can import. Names in Hindi, Tamil and other scripts stay readable, and numbers keep their + and zeros.',
		steps: [
			'Choose .vcf files, or an Excel or CSV table with a row for each person.',
			'For a table, check what each column holds. Then look at the possible duplicates and merge the ones that are the same person.',
			'Save as a vCard, Excel or CSV, or in the layout Google Contacts or Outlook expects.'
		],
		limits: [
			'Up to 50,000 contacts at a time. Reads vCard 2.1, 3.0 and 4.0, including older encodings.',
			'Tables have no place for photos. A vCard keeps them.',
			'If Excel has already turned a number into something like 9.19877E+11, its last digits are gone from the file. Those rows are listed.',
			'Excel can drop the + and the zeros at the start of a number when it opens a CSV file. Choose Excel for a table you want to open there.',
			'Google Contacts imports up to 3,000 contacts at a time. Save a longer list as a table, then cut it with “Split spreadsheet”.',
			'Nothing is saved or remembered until you choose to.'
		],
		faq: [
			{ q: 'Which vCard version should I choose?', a: '3.0 works with iPhone, Android, Google Contacts and most other apps. Some older phones only read 2.1.' },
			{ q: 'Are duplicates merged for me?', a: 'No. Family members can share a number, so contacts are only merged when you say so. You can undo a merge.' }
		]
	}
});

export const jsonFormat = defineTool({
	id: 'data.json-format',
	version: 1,
	title: 'Format JSON',
	summary: 'Pretty-print, minify or sort JSON — and find syntax errors.',
	category: 'data',
	keywords: ['json formatter', 'json validator', 'json beautifier', 'beautify', 'pretty print', 'minify', 'validate', 'lint', 'sort keys'],
	icon: 'braces',
	kind: 'transform',
	accepts: ['application/json'],
	produces: ['application/json'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{
			id: 'style',
			label: 'Style',
			type: 'select',
			default: 'pretty',
			options: [
				{ value: 'pretty', label: 'Pretty' },
				{ value: 'minify', label: 'Minify' }
			]
		},
		{ id: 'indent', label: 'Indent', type: 'select', default: '2', options: [{ value: '2', label: '2 spaces' }, { value: '4', label: '4 spaces' }, { value: 'tab', label: 'Tabs' }], showIf: { param: 'style', equals: 'pretty' } },
		{ id: 'sortKeys', label: 'Sort keys', type: 'boolean', default: false }
	],
	seo: {
		title: 'JSON formatter and validator — pretty-print or minify',
		answer: 'Format, minify and validate JSON with exact error positions — even multi-megabyte files, privately.',
		steps: ['Drop a .json file (or paste in JSON Studio).', 'Choose pretty or minified.', 'Press “{tool}”.']
	}
});

export const jsonStudio = defineTool({
	id: 'data.json-studio',
	version: 2,
	title: 'JSON Studio',
	summary: 'Paste JSON to validate, explore as a tree, query and convert.',
	category: 'data',
	keywords: ['json viewer', 'json validator', 'json tree', 'json path', 'formatter', 'yaml', 'flatten', 'unflatten', 'expand', 'escape', 'unescape', 'query JSON', 'jsonpath'],
	icon: 'file-braces',
	kind: 'studio',
	accepts: ['application/json', 'application/yaml'],
	produces: ['application/json', 'application/yaml', 'text/csv', 'text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'json-studio',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'JSON viewer — tree view, validate, format and convert',
		answer: 'A private JSON workbench: validate with precise errors, browse a collapsible tree, format, sort and convert to YAML or CSV.',
		steps: ['Paste or drop JSON.', 'Explore the tree, or choose Transform to flatten, expand, escape, unescape or query literal paths.', 'Copy or download the result.'],
		limits: ['Transform keeps number tokens and rejects duplicate keys. Up to 1 MiB, 48 levels, 100,000 values and 1,000 query matches. The Tree and Formatted JSON views use browser numbers; CSV is not a reversible format.']
	}
});

export const yamlJson = defineTool({
	id: 'data.yaml-json',
	version: 1,
	title: 'YAML to JSON converter',
	summary: 'Convert YAML to JSON — or JSON to YAML — as you paste, with exact error lines.',
	category: 'data',
	keywords: ['yaml to json', 'json to yaml', 'yml', 'convert yaml', 'kubernetes yaml', 'docker compose', 'openapi'],
	icon: 'list-tree',
	kind: 'studio',
	accepts: ['application/yaml', 'application/json'],
	produces: ['application/json', 'application/yaml'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'json-studio',
	mode: 'yaml',
	temporary: true,
	alias: 'data.json-studio',
	offlineReady: true,
	params: [],
	seo: {
		title: 'YAML to JSON converter — and JSON to YAML',
		answer: 'Paste YAML to get formatted JSON, or paste JSON to get YAML — with clear error positions, a tree view and downloads. Config files never leave your device.',
		steps: ['Paste YAML or JSON, or drop a .yaml or .json file.', 'See the converted result instantly.', 'Copy it or download the file.']
	}
});

export const csvJson = defineTool({
	id: 'data.csv-json',
	version: 1,
	title: 'CSV to JSON converter',
	summary: 'Turn CSV into JSON (numbers typed for you) — or JSON into CSV — as you paste.',
	category: 'data',
	keywords: ['csv to json', 'json to csv', 'convert csv', 'csv parser', 'tsv to json', 'spreadsheet to json'],
	icon: 'brackets',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values', 'application/json'],
	produces: ['application/json', 'text/csv'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'json-studio',
	mode: 'csv',
	temporary: true,
	alias: 'data.json-studio',
	offlineReady: true,
	params: [],
	seo: {
		title: 'CSV to JSON and JSON to CSV converter',
		answer: 'Paste CSV to get a JSON array with numbers and booleans detected, or paste JSON to get CSV with nested fields flattened — private and instant.',
		steps: ['Paste CSV or JSON, or drop a .csv or .json file.', 'Check the converted result.', 'Copy it or download the file. For whole folders, use Convert data.']
	}
});

export const csvStudio = defineTool({
	id: 'data.csv-studio',
	version: 2,
	title: 'CSV Studio',
	summary: 'Sort and profile tables, split or join CSV columns and choose export settings.',
	category: 'data',
	keywords: ['csv viewer', 'excel viewer', 'open csv', 'large csv', 'spreadsheet', 'filter', 'column stats', 'missing values', 'distribution', 'outliers', 'split columns', 'join columns', 'rename header', 'delimiter', 'quoting'],
	icon: 'table',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/json'],
	produces: ['text/csv', 'text/tab-separated-values', 'application/json'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'csv-studio',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'CSV viewer online — open, search and sort large files',
		answer: 'View CSV and Excel files with hundreds of thousands of rows: search, sort, see column stats and export — all locally.',
		steps: ['Drop CSV, TSV, JSON or Excel data.', 'Search and sort. Choose Profile for missing counts, distributions and optional outliers.', 'Export the filtered rows or use Edit columns on the original CSV or TSV to split, join and rename.'],
		limits: ['Column edits: 1 MiB, 10,000 rows and 100,000 cells. Profile: 256 columns and two million cells.']
	}
});

export const csvValidator = defineTool({
	id: 'data.csv-validator',
	version: 1,
	title: 'CSV validator',
	summary: 'Find duplicate or empty headings, uneven rows and broken quotes before cleaning a table.',
	category: 'data',
	keywords: ['validate csv', 'check csv', 'csv errors', 'lint', 'ragged rows', 'duplicate headers', 'tsv'],
	icon: 'badge-check',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values'],
	produces: [],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'csv-validator',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'CSV validator — find uneven rows and broken quotes',
		answer: 'Check the original CSV or TSV structure without changing the file. Quoted line breaks, doubled quotes and trailing empty fields are supported.',
		steps: ['Paste a table or choose a UTF-8 file.', 'Select the separator and check the table.', 'Review the original headings and problems by record number.'],
		limits: ['The first record is the heading row. This checks structure, not whether the values are correct.']
	}
});

export const ctfResults = defineTool({
	id: 'data.ctf-results',
	version: 1,
	title: 'CTF results cards',
	summary: 'Turn a completed scoreboard CSV into a PNG of ranks, team aliases and scores.',
	category: 'data',
	keywords: ['ctf', 'competition', 'scoreboard', 'standings', 'leaderboard', 'results card', 'tournament', 'team rankings', 'csv to png', 'capture the flag'],
	icon: 'trophy',
	kind: 'studio',
	accepts: ['text/csv'],
	maxFiles: 1,
	produces: ['image/png'],
	batch: 'none',
	env: 'main',
	ui: 'ctf-results',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'CTF results cards — scoreboard CSV to PNG',
		answer: 'Make a results card locally from an organiser’s final CSV. Choose and approve the three public columns; no other fields go on the card. Nothing is uploaded or published.',
		steps: ['Choose a completed CSV with headings or use fictional results.', 'Map rank, team alias and score to distinct columns.', 'Check the aliases, ranks and scores, approve the preview and download the PNG.'],
		limits: ['Use a comma-separated UTF-8 file up to 1 MiB. Tied teams keep their supplied ranks.', 'Only use public aliases you have permission to share.']
	}
});

export const tableChart = defineTool({
	id: 'data.table-chart',
	version: 1,
	title: 'Table chart maker',
	summary: 'Turn two table columns into a bar or line chart with a matching table and PNG download.',
	category: 'data',
	keywords: ['csv chart', 'csv to graph', 'plot data', 'bar graph', 'line graph', 'tsv', 'visualize data'],
	icon: 'chart-column',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values'],
	produces: ['image/png'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'table-chart',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Chart maker — bar and line charts from a CSV table',
		answer: 'Make a bar or line chart from a CSV or TSV table. See the values beside the chart, including negative numbers and gaps, and download a PNG.',
		steps: ['Paste a table or choose a file with headings.', 'Select the label and value columns, then choose Bar chart or Line chart.', 'Check the values and download the chart.'],
		limits: ['Up to 200 rows. Missing and non-numeric values leave gaps instead of turning into zero.']
	}
});

export const sampleData = defineTool({
	id: 'data.sample-data',
	version: 1,
	title: 'Sample data generator',
	summary: 'Create repeatable fictional records for testing, as CSV or JSON.',
	category: 'data',
	keywords: ['test data', 'dummy data', 'mock data', 'fake data', 'random csv', 'json generator', 'dataset', 'seed'],
	icon: 'flask-conical',
	kind: 'studio',
	accepts: [],
	produces: ['text/csv', 'application/json'],
	batch: 'none',
	maxFiles: 0,
	env: 'main',
	ui: 'sample-data',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Test data generator — fake records as CSV or JSON',
		answer: 'Generate up to 2,000 fictional records from a seed. Preview the rows and download the same data as CSV or JSON, with no real examples needed.',
		steps: ['Choose the number of records and a numeric seed.', 'Pick the fields and generate a preview.', 'Download either format. Reuse the same seed and fields to repeat the data.']
	}
});

export const toSql = defineTool({
	id: 'data.to-sql',
	version: 1,
	title: 'Table to SQL export',
	summary: 'Review CSV or JSON and write SQL INSERT statements or an IN list, without a database.',
	category: 'data',
	keywords: ['csv to sql', 'json to sql', 'tsv to sql', 'insert', 'in list', 'postgresql', 'sqlite', 'generate sql'],
	icon: 'file-output',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values', 'application/json'],
	produces: ['application/sql'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'table-sql',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'CSV to SQL converter — INSERT statements from a table',
		answer: 'Turn a local table into SQL text for SQLite or PostgreSQL. No queries run and no database is opened.',
		steps: ['Paste or choose a CSV, TSV or flat JSON table.', 'Review the rows, dialect, quoting and value types.', 'Check the SQL preview, then copy or download the text.'],
		limits: ['Up to 1 MiB, 10,000 rows, 128 columns and 100,000 cells. SQL column types and constraints are not checked.']
	}
});

export const sql = defineTool({
	id: 'data.sql',
	version: 1,
	title: 'SQL on files',
	summary: 'Query CSV and JSON files with SQL (SQLite in your browser).',
	category: 'data',
	keywords: ['sql', 'query', 'sqlite', 'join csv', 'group by', 'analytics'],
	icon: 'database',
	kind: 'studio',
	accepts: ['text/csv', 'text/tab-separated-values', 'application/json', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
	produces: ['text/csv'],
	batch: 'none',
	env: 'main',
	ui: 'sql',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Run SQL on CSV and JSON files in your browser',
		answer: 'Load CSV or JSON files as tables and run real SQL — joins, GROUP BY, window functions — with SQLite running on your device.',
		steps: ['Drop one or more CSV/JSON files (each becomes a table).', 'Write a query.', 'Export results as CSV.']
	}
});
