import { describe, expect, it } from 'vitest';
import { licenceIds, licenceParts } from './licence-ids.js';

describe('licence ids', () => {
	it('are found in SPDX expressions and in notes, in their current form', () => {
		expect(licenceIds('(MIT OR CC0-1.0)')).toEqual(['MIT', 'CC0-1.0']);
		expect(licenceIds('MIT (OpenAI Whisper) / Apache-2.0 (ONNX conversion)')).toEqual([
			'MIT',
			'Apache-2.0'
		]);
		expect(licenceIds('LGPL-3.0')).toEqual(['LGPL-3.0-only']);
		expect(licenceIds('GPL-2.0-only WITH Classpath-exception-2.0')).toEqual(['GPL-2.0-only']);
		expect(licenceIds('Public domain')).toEqual([]);
	});

	it('link only the licences with a published text', () => {
		expect(licenceParts('Apache-2.0 / MIT', ['MIT'])).toEqual([
			{ text: 'Apache-2.0' },
			{ text: ' / ' },
			{ text: 'MIT', id: 'MIT' }
		]);
		expect(licenceParts('LGPL-3.0', ['LGPL-3.0-only'])).toEqual([
			{ text: 'LGPL-3.0', id: 'LGPL-3.0-only' }
		]);
	});
});
