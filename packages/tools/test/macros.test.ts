import { createCipheriv, createHash } from 'node:crypto';
import { ToolError } from '@tiffin/core';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readCompound } from '../src/lib/cfb';
import { canClean, withoutMacros, withoutSheets } from '../src/security/macros/clean';
import { textsOf } from '../src/security/macros/code';
import { codeFile } from '../src/security/macros/export';
import { meaningOf, type Meaning } from '../src/security/macros/meaning';
import { openOfficeFile, type Office } from '../src/security/macros/open';
import { paint } from '../src/security/macros/paint';
import { compound, projectStreams, sampleFile, writeWorkbook, type Written } from '../src/security/macros/sample';
import { projectsIn, readProject } from '../src/security/macros/vba';
import { binarySheets, fromExcel, locked, oldSheets } from './macro-files';

const file = (name: string, data: Blob | Uint8Array) => ({ name, type: '', blob: data instanceof Blob ? data : new Blob([new Uint8Array(data)]) });
async function open(name: string, data: Blob | Uint8Array, password?: string): Promise<Office> {
	const office = await openOfficeFile(file(name, data), password);
	if ('asks' in office) throw new Error('It asks for a password');
	return office;
}
const workbook = async (...modules: Written[]) => writeWorkbook({ rows: [['x']], project: await compound(projectStreams(modules)) });
/** What's said about the code of one module, without making a file. */
const about = (code: string, { kind = 'module', program = 'excel', ...rest }: Partial<Office> & { kind?: Office['modules'][number]['kind'] } = {}): Meaning =>
	meaningOf({ program, newer: true, modules: [{ name: 'Module1', kind, code }], auto: [], links: [], differs: [], locked: false, searched: false, sealed: false, lockedWith: null, unread: [], blob: new Blob(), ...rest });
const can = (code: string, rest?: Parameters<typeof about>[1]) => about(`Sub Test()\n${code}\nEnd Sub`, rest).can.map(({ id }) => id);

describe('reads macros', () => {
	it('of a VBA project that Excel packed', () => {
		const [project] = projectsIn(readCompound(fromExcel())).map(readProject);
		expect(project!.modules.map(({ name, kind }) => [name, kind])).toEqual([['Module1', 'module'], ['ThisWorkbook', 'class'], ['Sheet1', 'class'], ['Sheet2', 'class'], ['Sheet3', 'class']]);
		expect(project!.modules[0]!.code).toMatch(/^Sub TestMacro\(\)\n[\s\S]+ {4}ActiveCell\.FormulaR1C1 = "This is a macro workbook"\n {4}Range\("A2"\)\.Select\nEnd Sub$/);
		expect(project).toMatchObject({ differs: [], locked: false, searched: false });
	});

	it('of Excel 4 in old and in binary workbooks', async () => {
		for (const [name, data] of [['old.xls', oldSheets()], ['new.xlsb', binarySheets()]] as const) {
			const office = await open(name, data);
			expect(office.modules, name).toEqual([{ name: 'Macro1', kind: 'sheet', hidden: 0, code: 'A1: =ALERT("This is a sample Excel 4 macro")\nA2: =HALT()' }]);
			expect(meaningOf(office).starts, name).toMatchObject([{ id: 'open', names: [{ name: 'Auto_Open (Macro1!$A$1)', place: { module: 0, line: 1 } }] }]);
		}
	});

	it('even if the project’s list of modules is gone', async () => {
		const { 'VBA/dir': _, ...streams } = projectStreams([{ name: 'Left', code: 'Sub AutoOpen()\nEnd Sub' }]);
		const office = await open('a.xlsm', writeWorkbook({ rows: [['x']], project: await compound(streams) }));
		expect(office.modules).toMatchObject([{ name: 'Left', code: 'Sub AutoOpen()\nEnd Sub' }]);
		expect(meaningOf(office).signs.map(({ id }) => id)).toEqual(['lost']);
	});

	it('with a compiled copy that says something else', async () => {
		const text = (own: string) => [0xb9, 0, own.length, 0, ...Buffer.from(own)];
		const differs = async (...texts: string[]) => meaningOf(await open('a.xlsm', await workbook({ name: 'Module1', code: 'Sub Hello()\nMsgBox "Good morning"\nEnd Sub', compiled: Uint8Array.from(texts.flatMap(text)) })));
		expect((await differs('Good morning', 'https://example.test/b')).copies).toEqual([{ module: 'Module1', texts: ['https://example.test/b'] }]);
		expect((await differs('First old text', 'Second old text', 'Good morning')).signs).toMatchObject([{ id: 'differs' }]);
		// VBA can keep one text from before a change.
		expect((await differs('Good evening', 'Good morning')).signs).toEqual([]);
	});
});

describe('puts texts together', () => {
	const texts = (code: string, formula = false) => textsOf([{ code, formula }])[0]!;

	it.each([
		['"pow" & "der"', 'powder'],
		['Chr(99) & ChrW$(&H61) & VBA.Chr(108) & Chr$(65 + 2) & ".exe"', 'calC.exe'],
		['StrReverse("exe.clac")', 'calc.exe'],
		['Replace("c#a#l#c.exe", "#", "")', 'calc.exe'],
		['Mid("xxcalc.exexx", 3, 8)', 'calc.exe'],
		['Join(Array("c", "a", "lc"), "")', 'calc'],
		['Chr(70 Xor 37) & "alc"', 'calc'],
		['"ca" + _\n  Left("lc.exe123", 6)', 'calc.exe']
	])('%s', (code, text) => {
		const made = texts(`x = ${code}`).find((own) => own.text === text);
		expect(made, JSON.stringify(texts(`x = ${code}`))).toBeTruthy();
		if (!code.includes('\n')) expect(made!.hidden).toBe(true);
	});

	it('across lines, constants and functions', () => {
		const code = 'Const A = "ca" & "lc"\nFunction Name2()\nName2 = A & ".exe"\nEnd Function\nSub B()\ns = ""\ns = s & "one "\ns = s & "two"\nx = Name2() & " " & Unknown & "!"\nEnd Sub';
		expect(texts(code).map(({ text, line }) => [text, line])).toEqual([['calc', 1], ['calc.exe', 3], ['one two', 8], ['calc.exe \ufffc!', 9]]);
	});

	it('from the cells of a macro sheet, also ones that a command fills', () => {
		const code = 'A1: =CHAR(104)&"ttp"\nA2: =FORMULA(A1&"://example.test/x",B1)\nA3: =OPEN($B$1)';
		expect(texts(code, true).filter(({ line }) => line === 3).map(({ text }) => text)).toEqual(['http://example.test/x']);
	});

	it('and not what ordinary code does', () => {
		for (const code of ['x = "He said " & Chr(34) & name & Chr(34) & Chr(13) & Chr(10)', 'x = Replace(y, ",", "")', 'x = Replace("1,5", ",", ".")', 'x = "version-v" & version', "' \"ca\" & \"lc\"", 'x = "A long text that goes" & _\n "on here"'])
			expect(texts(code).filter(({ hidden }) => hidden), code).toEqual([]);
	});

	it('in Base64, as numbers, and as PowerShell wants it', () => {
		const wide = Buffer.from('start calc.exe', 'utf16le').toString('base64');
		for (const text of [Buffer.from('https://example.test/a').toString('base64'), Buffer.from('https://example.test/a').toString('hex')]) expect(about(`x = "${text}"`).hosts).toMatchObject([{ host: 'example.test', hidden: true }]);
		expect(about(`x = "program -e ${wide}"`).hidden).toMatchObject([{ text: 'start calc.exe', line: 1 }]);
		// It has the right letters for it, and is a name.
		expect(about('x = "CustomerNameTextBox1"').hidden).toEqual([]);
	});
});

describe('says what macros can do', () => {
	it.each([
		['start', 'x = Shell("calc.exe", 1)'], ['start', 'If a Then Shell "calc.exe"'], ['start', 'CreateObject("WScr" & "ipt.Shell").Run "calc.exe"'], ['start', 'GetObject("winmgmts:").Get("Win32_" & "Process").Create "calc.exe"'],
		['fetch', 'CreateObject("MSXML2.ServerXMLHTTP.6.0").Open "GET", a'], ['fetch', 'Workbooks.Open "https://example.test/a.xlsx"'], ['fetch', 'With ActiveSheet.QueryTables.Add("URL;https://example.test", r)'],
		['files', 'Kill path'], ['files', '10 Kill path'], ['files', 'Open path For Output As #1'], ['files', 'Name a As b'], ['files', 'ThisWorkbook.SaveAs path'], ['registry', 'x = GetSetting("a", "b", "c")'],
		['code', 'Application.ExecuteExcel4Macro "a()"'], ['macros', 'ThisWorkbook.VBProject.VBComponents.Import a'], ['mail', 'Set o = CreateObject("Outlook.Application")'], ['who', 'x = Environ("USERNAME")'],
		['keys', 'SendKeys "{ENTER}"'], ['later', 'Application.OnTime Now + 1, "Test"'], ['hide', 'Sheets(1).Visible = xlSheetVeryHidden'], ['hide', 'Application.Visible = False']
	])('%s: %s', (id, code) => expect(can(code)).toContain(id));

	it('and names functions of Windows', () => {
		const code = 'Private Declare PtrSafe Function Get Lib "url" & "mon" Alias "URLDownloadToFileA" (ByVal a As Long) As Long';
		expect(about(code).can.map(({ id, places }) => [id, places[0]!.line])).toEqual([['fetch', 1], ['system', 1]]);
	});

	it.each(['form.Run', 'Dim shell As Object', 'shell = 1', 'Name = "x"', "' Shell \"calc.exe\"", 'Rem Kill path', 'x = "Shell, Kill and Open"', 'Sheets("Output").Select', 'Workbooks.Open path', 'x = openFile', 'Call Test(shell)', "' a note that goes on _\n Kill path"])('nothing for %s', (code) => expect(can(code)).toEqual([]));

	it('on a macro sheet', () => {
		const { can: list, signs } = about('', { modules: [{ name: 'M', kind: 'sheet', hidden: 2, code: 'A1: =EXEC("calc.exe")\nA2: =FORMULA("=HALT()",A3)\nA3: text with EXEC(1)' }], auto: [{ when: 'open', name: 'Auto_Open', place: 'M!$A$1' }] });
		expect(list.map(({ id, places }) => [id, places.map(({ line }) => line)])).toEqual([['start', [1]], ['code', [2]]]);
		expect(signs.map(({ id }) => id)).toEqual(['acts', 'sheet']);
	});
});

describe('says when they run', () => {
	const starts = (code: string, rest?: Parameters<typeof about>[1]) => about(code, rest).starts.map(({ id, names }) => [id, names.map(({ name }) => name).join()]);

	it('by the names that Office looks for, in the module where it does', () => {
		const code = 'Private Sub Workbook_Open()\nEnd Sub\nSub Worksheet_Change(ByVal Target As Range)\nEnd Sub\nSub Box1_MouseMove()\nEnd Sub\nSub Button1_Click()\nEnd Sub';
		expect(starts(code, { kind: 'class' })).toEqual([['open', 'Workbook_Open'], ['change', 'Worksheet_Change'], ['control', 'Box1_MouseMove']]);
		expect(starts(code)).toEqual([]);
		expect(starts('Sub AUTO_OPEN()\nEnd Sub\nFunction AutoClose()\nEnd Function')).toEqual([['open', 'AUTO_OPEN'], ['close', 'AutoClose']]);
		expect(starts("' Sub Auto_Open()\nCall Auto_Open\nx = \"Sub Auto_Open()\"")).toEqual([]);
		const command = 'Sub FileSave()\nEnd Sub\nSub ToolsMacro()\nEnd Sub';
		expect(starts(command)).toEqual([]);
		expect(about(command, { program: 'word' })).toMatchObject({ starts: [{ id: 'command' }], signs: [{ id: 'editor' }] });
	});

	it('and follows the calls from there', () => {
		const rest = 'Sub First()\nApplication.OnTime Now, "Second"\nEnd Sub\nSub Second()\nShell "calc.exe"\nEnd Sub\nSub Alone()\nKill path\nEnd Sub';
		const { starts: list, signs } = about(`Sub Auto_Open()\nFirst\nEnd Sub\n${rest}`);
		expect(list[0]!.can).toEqual(['Start other programs', 'Start again later by itself']);
		expect(signs.map(({ id }) => id)).toEqual(['acts']);
		expect(about(`Sub Auto_Open()\nMsgBox "Hello"\nEnd Sub\n${rest}`)).toMatchObject({ starts: [{ can: [] }], signs: [] });
	});
});

describe('finds what a document does without macros', () => {
	const document = (parts: Record<string, string>) => {
		const encode = (text: string) => new TextEncoder().encode(text);
		const all = {
			'[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
			'_rels/.rels': '<Relationships><Relationship Id="a" Type="http://x/officeDocument" Target="/word/document.xml"/></Relationships>', 'word/document.xml': '<w:document/>', ...parts
		};
		return zipSync(Object.fromEntries(Object.entries(all).map(([name, text]) => [name, encode(text)])));
	};
	const run = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
	const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;

	it('such as a template from another computer, which a copy leaves out', async () => {
		const office = await open('a.docx', document({
			'word/_rels/settings.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://x/attachedTemplate" Target="https://example.test/a.dotm" TargetMode="External"/></Relationships>',
			'word/settings.xml': '<w:settings><w:zoom w:percent="100"/><w:attachedTemplate r:id="rId1"/></w:settings>', 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="s" Type="http://x/settings" Target="settings.xml"/></Relationships>'
		}));
		expect(office.links).toEqual([{ id: 'template', text: 'https://example.test/a.dotm' }]);
		expect(meaningOf(office).signs.map(({ id }) => id)).toEqual(['template']);
		const { blob, name } = await withoutMacros(office, 'a.docx');
		const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		expect(name).toBe('a-without-macros.docx');
		expect(new TextDecoder().decode(parts['word/settings.xml'])).toBe('<w:settings><w:zoom w:percent="100"/></w:settings>');
		expect(new TextDecoder().decode(parts['word/_rels/settings.xml.rels'])).toBe('<Relationships></Relationships>');
	});

	it('or a field that asks another program, also in pieces and letter by letter', async () => {
		const letters = `${mark('begin')}${run(' QUOTE 68 68 69 ')}${mark('separate')}DDE${mark('end')}`;
		const office = await open('a.docx', document({ 'word/document.xml': `<w:document>${mark('begin')}${letters}${run('AUTO c:\\\\x.exe ')}${run('&quot;a&quot;')}${mark('end')}<w:fldSimple w:instr=' INCLUDEPICTURE "https://example.test/a.png" '/></w:document>` }));
		expect(office.links).toEqual([{ id: 'dde', text: 'DDEAUTO c:\\\\x.exe "a"' }, { id: 'picture', text: 'https://example.test/a.png' }]);
	});

	it('but not a link that people click, or the template on their own computer', async () => {
		const link = (type: string, target: string) => `<Relationship Id="${type}" Type="http://x/${type}" Target="${target}" TargetMode="External"/>`;
		const office = await open('a.docx', document({ 'word/_rels/document.xml.rels': `<Relationships>${link('hyperlink', 'https://example.test')}${link('attachedTemplate', 'C:\\Templates\\Normal.dotm')}</Relationships>` }));
		expect(office.links).toEqual([]);
		expect(canClean(office)).toBe(false);
	});
});

describe('opens locked files', () => {
	/** Encrypted as Office 2007 does it, by Node's own code. */
	async function lock(data: Uint8Array, password: string): Promise<Uint8Array> {
		const sha = (...parts: Uint8Array[]) => new Uint8Array(createHash('sha1').update(Buffer.concat(parts)).digest());
		const u32 = (...values: number[]) => new Uint8Array(new Uint32Array(values).buffer);
		const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
		let key = sha(salt, Buffer.from(password, 'utf16le'));
		for (let i = 0; i < 50_000; i++) key = sha(u32(i), key);
		key = sha(key, u32(0));
		const own = sha(Uint8Array.from({ length: 64 }, (_, i) => 0x36 ^ (key[i] ?? 0))).subarray(0, 16);
		const cipher = (bytes: Uint8Array) => {
			const aes = createCipheriv('aes-128-ecb', own, null).setAutoPadding(false);
			return new Uint8Array(Buffer.concat([aes.update(Buffer.concat([bytes, new Uint8Array(-bytes.length & 15)])), aes.final()]));
		};
		const check = Uint8Array.from({ length: 16 }, (_, i) => 200 - i);
		const info = Buffer.concat([Uint8Array.from([3, 0, 2, 0]), u32(0x24, 32, 0x24, 0, 0x660e, 0x8004, 128, 24, 0, 0), u32(16), salt, cipher(check), u32(20), cipher(sha(check))]);
		return compound({ EncryptionInfo: new Uint8Array(info), EncryptedPackage: new Uint8Array(Buffer.concat([u32(data.length, 0), cipher(data)])) });
	}

	it('with the right password only', async () => {
		expect(await openOfficeFile(file('a.xlsx', locked()))).toEqual({ asks: 'password', wrong: false });
		expect(await openOfficeFile(file('a.xlsx', locked()), 'Tiffin')).toEqual({ asks: 'password', wrong: true });
		expect(await open('a.xlsx', locked(), 'tiffin')).toMatchObject({ program: 'excel', modules: [], lockedWith: 'password' });
	});

	it('and with the one that Excel has for everybody, which is a sign', async () => {
		const sample = new Uint8Array(await (await sampleFile()).arrayBuffer());
		const office = await open('a.xlsm', await lock(sample, ['Velvet', 'Sweatshop'].join('')));
		expect(office.lockedWith).toBe('excel');
		expect(office.modules).toHaveLength(3);
		expect(meaningOf(office).signs.map(({ id }) => id)).toContain('built-in');
		expect(new Uint8Array(await office.blob.arrayBuffer())).toEqual(sample);
		expect(await openOfficeFile(file('a.xlsm', await lock(sample, 'else')))).toEqual({ asks: 'password', wrong: false });
	});
});

describe('makes a copy without macros', () => {
	it('with everything else as it was', async () => {
		const source = await sampleFile();
		const office = await open('list.xlsm', source);
		const { blob, name, left, signed } = await withoutMacros(office, 'list.xlsm');
		expect({ name, left, signed }).toEqual({ name: 'list-without-macros.xlsx', left: [], signed: false });
		const [before, after] = [unzipSync(new Uint8Array(await source.arrayBuffer())), unzipSync(new Uint8Array(await blob.arrayBuffer()))];
		expect(Object.keys(after)).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']);
		for (const part of ['_rels/.rels', 'xl/worksheets/sheet1.xml']) expect(after[part]).toEqual(before[part]);
		const text = (part: string) => new TextDecoder().decode(after[part]);
		expect(text('[Content_Types].xml')).not.toMatch(/macro|vba/i);
		expect(text('xl/workbook.xml')).toMatch(/<sheets><sheet name="Prices" sheetId="1" r:id="rId1"\/><\/sheets><\/workbook>$/);
		const again = await open(name, blob);
		expect(meaningOf(again)).toEqual({ starts: [], can: [], hidden: [], copies: [], hosts: [], signs: [] });
	});

	it('where names and views still mean the same sheets', () => {
		const sheets = ['<sheet name="M" r:id="m"/>', '<sheet name="A" state="hidden" r:id="a"/>', '<sheet name="N &amp; O" r:id="n"/>', '<sheet name="B" state="hidden" r:id="b"/>'].join('');
		const names = ['<definedName name="_xlnm.Print_Area" localSheetId="3">B!$A$1</definedName>', '<definedName name="x" localSheetId="0">1</definedName>', '<definedName name="y">\'N &amp; O\'!$A$1</definedName>', '<definedName name="z">A!$M$1</definedName>'].join('');
		const { xml, names: gone } = withoutSheets(`<workbook><bookViews><workbookView firstSheet="2" activeTab="3"/></bookViews><sheets>${sheets}</sheets><definedNames>${names}</definedNames></workbook>`, new Set(['m', 'n']));
		expect(gone).toEqual(['M', 'N & O']);
		// One sheet has to be shown, or Excel doesn't open it.
		expect(xml).toBe('<workbook><bookViews><workbookView firstSheet="0" activeTab="1"/></bookViews><sheets><sheet name="A" r:id="a"/><sheet name="B" state="hidden" r:id="b"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="1">B!$A$1</definedName><definedName name="z">A!$M$1</definedName></definedNames></workbook>');
		expect(() => withoutSheets('<workbook><sheets><sheet name="M" r:id="m"/></sheets></workbook>', new Set(['m']))).toThrow('nothing but macros');
	});

	it('unless the macros are part of a binary workbook, or the file is too old', async () => {
		const office = await open('a.xlsb', binarySheets());
		await expect(withoutMacros(office, 'a.xlsb')).rejects.toThrow('No copy without macros');
		expect(canClean(await open('a.xls', oldSheets()))).toBe(false);
	});
});

it('saves the code as files that Office can import', async () => {
	const { modules } = await open('a.xlsm', await sampleFile());
	const { name, blob } = codeFile(modules, 'a');
	const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
	expect([name, ...Object.keys(files)]).toEqual(['a-macros.zip', 'ThisWorkbook.cls', 'Prices.bas', 'Data.txt']);
	expect(new TextDecoder().decode(files['Prices.bas'])).toMatch(/^Attribute VB_Name = "Prices"\r\n' Invented[\s\S]+\r\nEnd Function\r\n$/);
	expect(codeFile([{ name: 'A/B', kind: 'module', code: 'x' }], 'a').name).toBe('A_B.bas');
});

it('colours code without changing it', () => {
	const code = 'If a = "Then" Then Exit Sub \' If\n\tx = 1.5: Y = [A1] _\n\t& "b"\nRem As\nEnd If';
	const lines = paint(code);
	expect(lines.map((line) => line.map(({ text }) => text).join('')).join('\n')).toBe(code);
	expect(lines[0]!.filter(({ kind }) => kind)).toEqual([{ kind: 'key', text: 'If' }, { kind: 'text', text: '"Then"' }, { kind: 'key', text: 'Then' }, { kind: 'key', text: 'Exit' }, { kind: 'key', text: 'Sub' }, { kind: 'note', text: "' If" }]);
	expect(lines[3]).toEqual([{ kind: 'note', text: 'Rem As' }]);
});

it('survives damaged files and says what’s wrong', async () => {
	await expect(openOfficeFile(file('a.docm', new Uint8Array()))).rejects.toThrow('is empty');
	await expect(openOfficeFile(file('a.docm', new TextEncoder().encode('Hello')))).rejects.toThrow('isn’t a Word, Excel or PowerPoint file');
	const files = [new Uint8Array(await (await sampleFile()).arrayBuffer()), oldSheets(), binarySheets(), await compound(projectStreams([{ name: 'A', code: 'Sub A()\nShell "x"\nEnd Sub' }])), locked()];
	let seed = 7;
	const random = (n: number) => (seed = (seed * 48271) % 0x7fffffff) % n;
	for (const source of files)
		for (let n = 0; n < 60; n++) {
			const bytes = new Uint8Array(source);
			if (n % 4 === 3) bytes.fill(random(256), random(bytes.length), random(bytes.length));
			else for (let i = 0; i <= n % 8; i++) bytes[random(bytes.length)] = random(256);
			const office = await openOfficeFile(file('a.xlsm', n % 10 === 9 ? bytes.subarray(0, random(bytes.length)) : bytes)).catch((error: unknown) => {
				if (!(error instanceof ToolError)) throw error;
			});
			if (!office || 'asks' in office) continue;
			meaningOf(office);
			if (canClean(office)) await withoutMacros(office, 'a.xlsm').catch((error: unknown) => {
				if (!(error instanceof ToolError)) throw error;
			});
		}
}, 60_000);

it('doesn’t take long for code that’s written to keep it busy', () => {
	const began = performance.now();
	for (const code of [`x = ${'('.repeat(100_000)}`, `x = ${'"a" & '.repeat(100_000)}"b"`, 's = s & "abcdefgh"\n'.repeat(30_000), `x = Array(${'1,'.repeat(200_000)}1)`, '"'.repeat(200_000), ' _\n'.repeat(100_000), `x = "${'QUJD'.repeat(50_000)}"`, `Sub A()\n${'A: A\n'.repeat(50_000)}End Sub`]) about(code);
	expect(performance.now() - began).toBeLessThan(20_000);
}, 60_000);
