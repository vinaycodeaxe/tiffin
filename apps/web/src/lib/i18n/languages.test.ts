import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { phrase, renderMessage, type MessageValues } from '@tiffin/core';
import { expect, it } from 'vitest';
import { intlLocale, locales, plain, shield } from './languages';

/** A text as tr() makes it where people read from right to left. [ … | runs from left to right, < … | the other way. */
const shown = (text: string, values?: MessageValues) =>
	renderMessage(phrase(text, values), undefined, shield)
		.replaceAll('\u2066', '[')
		.replaceAll('\u2067', '<')
		.replaceAll('\u2069', '|');

it('keeps an inserted value apart from the text around it', () => {
	const name = '2027-invoice.xlsm';
	expect(shown('تم حفظ {name}', { name })).toBe('تم حفظ [2027-invoice.xlsm|');
	expect(shown('{name}: {n} صفحة', { name, n: 12 })).toBe('[2027-invoice.xlsm|: [12| صفحة');
	expect(shown('افتح «{name}».', { name: 'فاتورة 3.pdf' })).toBe('افتح «<فاتورة 3.pdf|».');
	expect(shown('{missing} {empty}', { empty: '' })).toBe('[{missing}| ');
});

it('runs a translated value like its language, even if it begins with “PDF”', () => {
	const title = 'PDF کا سائز کم کریں';
	expect(shown('اگلا: {title}', { title })).toBe(`اگلا: <${title}|`);
	const size = phrase('حجم {size}', { size: '25 MB' });
	expect(shown('التالي: {size}', { size })).toBe('التالي: <حجم [25 MB||');
});

it('takes along what touches a value', () => {
	const cases: [string, MessageValues, string][] = [
		['بمعدل {rate}% لكل سنة', { rate: 7.5 }, 'بمعدل [7.5%| لكل سنة'],
		['الخطوة {index}/{count}: {title}', { index: 3, count: 12, title: 'x' }, 'الخطوة [3/12|: [x|'],
		['المدة {h}:{m}.', { h: 7, m: 32 }, 'المدة [7:32|.'],
		['من -{a} إلى {b}', { a: 5, b: 9 }, 'من [-5| إلى [9|'],
		['الشبكة /{prefix} هي', { prefix: 24 }, 'الشبكة [/24| هي'],
		['كم/{unit}، وما-{n}', { unit: 'h', n: 2 }, 'كم/[h|، وما-[2|'],
		['الإجمالي: ₹{total}.', { total: '1,200' }, 'الإجمالي: [₹1,200|.'],
		['هو UTC{own}، لكن', { own: '+05:30' }, 'هو [UTC+05:30|، لكن'],
		['المقطع BEGIN:{name} غير مغلق', { name: 'VCARD' }, 'المقطع [BEGIN:VCARD| غير مغلق'],
		['توقع </{name}> هنا', { name: 'p' }, 'توقع [</p>| هنا'],
		['بين {from}:00 و{to}:59', { from: 9, to: 17 }, 'بين [9:00| و[17:59|'],
		['عند {scale}×، {w}×{h}', { scale: 4, w: 80, h: 60 }, 'عند [4×|، [80×60|'],
		['{count}{value} مطابقة', { count: 12, value: '+' }, '[12+| مطابقة']
	];
	for (const [text, values, expected] of cases) expect(shown(text, values)).toBe(expected);
});

it('leaves out what only joins a value to the text before it', () => {
	const values = { name: 'a.mp4', value: ' · 25 MB' };
	expect(shown('«{name}»{value}', values)).toBe('«[a.mp4|» · [25 MB|');
	expect(shown('لا يمكن{value}.', { value: ' و3 أخرى' })).toBe('لا يمكن <و3 أخرى|.');
});

it('keeps the width in front of the height', () => {
	expect(shown('أطلس · 1080 × 1920 px')).toBe('أطلس · [1080 × 1920 px|');
	expect(shown('عکس ۴۰۰۰\u00a0×\u00a0۳۰۰۰ پیکسلی')).toBe('عکس [۴۰۰۰\u00a0×\u00a0۳۰۰۰| پیکسلی');
	expect(shown('نحو {w} × {h} بكسل', { w: 1080, h: 1920 })).toBe('نحو [1080 × 1920| بكسل');
	expect(shown('ورق {size}', { size: 'مخصص 210 × 297' })).toBe('ورق <مخصص [210 × 297||');
});

it('keeps a unit behind its number', () => {
	expect(shown('اختر 100 KB أو 1 MB.')).toBe('اختر [100 KB| أو [1 MB|.');
	expect(shown('جواز — 3.5×4.5 cm، 20–50 KB')).toBe('جواز — [3.5×4.5 cm|، [20–50 KB|');
	expect(shown('نسبة 10% شائعة')).toBe('نسبة [10%| شائعة');
	expect(shown('خلال {ms} ms، بسرعة {n} MB/s', { ms: 12, n: 3 })).toBe(
		'خلال [12 ms|، بسرعة [3 MB/s|'
	);
	expect(shown('{value}{max} KB', { value: 'الحد الأقصى ', max: 500 })).toBe(
		'<الحد الأقصى [500 KB||'
	);
	expect(shown('خلال \u2066{ms} ms\u2069', { ms: 12 })).toBe('خلال [12 ms|');
	expect(shown('فتح RAR أو 7z، بدقة 1080p')).toBe('فتح RAR أو [7z|، بدقة [1080p|');
	expect(shown('من −100% إلى +12، مثل 1e-6')).toBe('من [−100%| إلى [+12|، مثل [1e-6|');
	expect(shown('رفع ₹10,000 أو \u200e#7ea6cf')).toBe('رفع [₹10,000| أو \u200e[#7ea6cf|');
	expect(shown('بين -24 و+12 dB، و$2')).toBe('بين [-24| و[+12 dB|، و[$2|');
	// A number by itself needs nothing.
	for (const text of ['3 ملفات PDF 2.0', 'الصفحات 1-2، عند 7:32', 'الملف smime.p7m'])
		expect(shown(text)).toBe(text);
});

it('keeps Latin words together with the number after them', () => {
	expect(shown('شرائح GST 18% و5%')).toBe('شرائح [GST 18%| و[5%|');
	expect(shown('تعذّر التحميل (HTTP {status}).', { status: 404 })).toBe(
		'تعذّر التحميل ([HTTP 404|).'
	);
	expect(shown('قيمة \u200e-F {name}: {n}', { name: 'a.txt', n: 2 })).toBe(
		'قيمة \u200e[-F a.txt|: [2|'
	);
	expect(shown('ISO 8601 ({zone})', { zone: 'Asia/Tehran' })).toBe('[ISO 8601 (Asia/Tehran)|');
	expect(shown('{title} (px)', { title: 'العرض 2' })).toBe('<العرض 2 (px)|');
	expect(shown('{name} · {size}', { name: 'a.txt', size: '9 KB' })).toBe('[a.txt| · [9 KB|');
	expect(shown('Base64')).toBe('Base64');
});

it('turns an arrow to where the text goes on', () => {
	expect(shown('{n} ملف → {name}', { n: 3, name: 'a.zip' })).toBe('[3| ملف ← [a.zip|');
	expect(shown('{a} MB → {b} MB', { a: 12, b: 5 })).toBe('[12 MB| ← [5 MB|');
	expect(shown('صور iPhone → جاهزة للويب')).toBe('صور iPhone ← جاهزة للويب');
	expect(shown('اختر Copy → Copy as cURL')).toBe('اختر Copy → Copy as cURL');
	expect(shown('{name} → {w}×{h} PNG', { name: 'a.jpg', w: 80, h: 60 })).toBe(
		'[a.jpg → 80×60 PNG|'
	);
});

it('keeps a formula of numbers together, but not one with words in it', () => {
	expect(shown('25 ÷ 200 × 100 · مثلًا')).toBe('[25 ÷ 200 × 100| · مثلًا');
	expect(shown('{a} ÷ {b} × 100 · مثلًا', { a: 25, b: 200 })).toBe('[25 ÷ 200 × 100| · مثلًا');
	expect(shown('أجر آخر شهر ÷ 26 × 15 × سنوات الخدمة')).toBe(
		'أجر آخر شهر ÷ 26 × 15 × سنوات الخدمة'
	);
	expect(shown('{n} ضغطة ÷ {size} ÷ {m} دقيقة', { n: 90, size: 5, m: 2 })).toBe(
		'[90| ضغطة ÷ [5| ÷ [2| دقيقة'
	);
});

it('takes the marks out of what leaves the page', () => {
	const text = phrase('\u200f{name}: {count}', { name: 'a.pdf', count: 3 });
	expect(plain(renderMessage(text, undefined, shield))).toBe('a.pdf: 3');
	// This one belongs to Persian words.
	expect(plain('می\u200cشود')).toBe('می\u200cشود');
});

it('writes numbers and dates as in the reader’s region, with the digits 0 to 9', () => {
	const day = new Date(Date.UTC(2027, 0, 2));
	const shown = (locale: string) => [
		(1234567.5).toLocaleString(locale),
		day.toLocaleDateString(locale, { timeZone: 'UTC' })
	];
	expect(shown(intlLocale('en', ['hi-IN', 'en-IN', 'en-US']))).toEqual(['12,34,567.5', '2/1/2027']);
	expect(shown(intlLocale('en', ['de-DE', 'en-US@posix']))).toEqual(['1,234,567.5', '1/2/2027']);
	expect(shown(intlLocale('fa', ['fa-IR']))).toEqual(['1,234,567.5', '1405/10/12']);
	expect(shown(intlLocale('bn'))).toEqual(['12,34,567.5', '2/1/2027']);
	expect(intlLocale('ar', ['ar-SA'])).toBe('ar-SA-u-ca-gregory-nu-latn');
	expect(intlLocale('pt-BR', ['pt-PT'])).toMatch(/^pt-BR-u/);
});

it('leaves no number or date to the digits of a language', () => {
	const found = ['src', '../../packages/core/src', '../../packages/tools/src'].flatMap((dir) =>
		readdirSync(dir, { recursive: true, encoding: 'utf8' })
			.filter((file) => /\.(ts|svelte)$/.test(file) && !/\.test\.ts$/.test(file))
			// There, it's about how the browser writes them.
			.filter((file) => !file.endsWith('fingerprint.ts'))
			.flatMap((file) =>
				[
					...readFileSync(join(dir, file), 'utf8').matchAll(
						/(?:\.toLocale(?:Date|Time)?String|new Intl\.(?:Number|DateTime|RelativeTime)Format)\(\s*(?:\)|undefined|language\.current\b(?! ===))(?!.*numberingSystem)/g
					)
				].map(([call]) => `${join(dir, file)}: ${call}`)
			)
	);
	expect(found, 'Use language.intl on the page, and formatCount() in packages').toEqual([]);
});

it('has the digits 0 to 9 in translations, too', () => {
	const found = locales.slice(1).flatMap((locale) => {
		const pack = JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as object;
		return Object.entries(pack)
			.filter(([, text]) => /[^\P{Nd}0-9]/u.test(text as string))
			.map(([english]) => `${locale}: ${english}`);
	});
	expect(found).toEqual([]);
});
