import { describe, expect, it } from 'vitest';
import { METRICS, readVector, scoresOf, severityOf, startOf, vectorOf, type Version } from '../src/security/cvss';

const score = (vector: string) => {
	const { version, values } = readVector(vector);
	return scoresOf(version, values).score;
};

describe('CVSS 4.0', () => {
	// From FIRST's test vectors (github.com/FIRSTdotorg/cvss-resources). All 461,444 with a score were compared once.
	it.each([
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H', 10],
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H/E:P', 9.3],
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H/E:P/CR:H/IR:H/AR:H/MSI:S/MSA:S', 9.8],
		// The exact result is 9.05. FIRST's calculator says 9.0.
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:L/E:U', 9],
		['CVSS:4.0/AV:L/AC:L/AT:P/PR:L/UI:P/VC:L/VI:N/VA:H/SC:N/SI:N/SA:L/E:U/CR:L/IR:M/AR:H/MAV:L/MAC:L/MAT:P/MPR:H/MUI:N/MVC:L/MVI:X/MVA:X/MSC:L/MSI:N/MSA:X/S:X/AU:X/R:U/V:D/RE:X/U:Green', 1.5],
		['CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:L/SC:H/SI:H/SA:H/E:A/CR:L/IR:L/AR:X/MAV:N/MAC:X/MAT:P/MPR:N/MUI:P/MVC:H/MVI:L/MVA:H/MSC:N/MSI:N/MSA:N/S:P/AU:N/R:A/V:D/RE:M/U:Amber', 5.9],
		// From FIRST's examples: Heartbleed and Log4Shell.
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N/E:A', 8.7],
		['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:A', 9.3],
		['CVSS:4.0/AV:P/AC:H/AT:P/PR:H/UI:A/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N', 0]
	])('%s: %d', (vector, expected) => expect(score(vector)).toBe(expected));

	it('says what went into the score', () => {
		const name = (rest: string) => {
			const { version, values } = readVector(`CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N${rest}`);
			return scoresOf(version, values).name;
		};
		expect([name(''), name('/E:A'), name('/CR:L'), name('/E:P/MAV:L'), name('/S:P/U:Red')]).toEqual(['CVSS-B', 'CVSS-BT', 'CVSS-BE', 'CVSS-BTE', 'CVSS-B']);
	});
});

describe('CVSS 3.1', () => {
	// FIRST's reference code (cvsscalc31.js) gives the same for all 2,592 base vectors, each with 19 random additions.
	it('has a score for each group that’s filled in', () => {
		const parts = (vector: string) => {
			const { version, values } = readVector(vector);
			return scoresOf(version, values).parts;
		};
		expect(parts('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N/E:F/RL:O/RC:C')).toEqual([['Base Score', 7.5], ['Temporal Score', 7]]);
		expect(parts('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H')).toEqual([['Base Score', 10]]);
		expect(parts('CVSS:3.1/AV:L/AC:H/PR:L/UI:N/S:U/C:H/I:H/A:H/E:P/CR:H/MAV:N')).toEqual([['Base Score', 7], ['Temporal Score', 6.6], ['Environmental Score', 7.1]]);
		expect(score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N')).toBe(6.1);
		expect(score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N')).toBe(0);
	});
});

describe('vectors', () => {
	it('finds one in a text, puts it in order and leaves out what isn’t defined', () => {
		const tidy = (text: string) => {
			const { version, values } = readVector(text);
			return vectorOf(version, values);
		};
		expect(tidy('Score 9.3 (cvss:4.0/E:a/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/MAV:X/U:clear).')).toBe('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:A/U:Clear');
		expect(readVector('CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N')).toMatchObject({ version: '3.1', isOld: true });
		for (const version of Object.keys(METRICS) as Version[]) expect(scoresOf(version, startOf(version)).score).toBe(0);
	});

	it.each([
		'', 'hello', 'AV:N/AC:L/Au:N/C:P/I:P/A:P', 'CVSS:5.0/AV:N', 'CVSS:4.0/', 'CVSS:4.0/AV:N', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N/A:N',
		'CVSS:3.1/AV:N/AC:L/AT:N/PR:N/UI:N/S:U/C:H/I:N/A:N', 'CVSS:3.1/AV:Q/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N/__proto__:N'
	])('refuses “%s”', (text) => expect(() => readVector(text)).toThrow());

	it('names the severity', () => {
		expect([0, 0.1, 3.9, 4, 6.9, 7, 8.9, 9, 10].map(severityOf)).toEqual(['None', 'Low', 'Low', 'Medium', 'Medium', 'High', 'High', 'Critical', 'Critical']);
	});
});
