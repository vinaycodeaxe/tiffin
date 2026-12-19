import { expect, it } from 'vitest';
import { photoPack } from './photo-pack';

it('checks each JPG before ZIP and reserves real names before resolving clashes', () => {
	const photo = (name: string, size: number) => ({
		name,
		type: 'image/jpeg',
		blob: new Blob([new Uint8Array(size)])
	});
	const files = [
		photo('SKU.jpg', 300_000),
		photo('sku.jpg', 300_001),
		photo('sku (2).jpg', 307_201),
		photo('é'.repeat(128) + '.jpg', 100)
	];
	const pack = photoPack(files, 300);
	expect(pack.sizes).toEqual(['pass', 'review', 'fail', 'pass']);
	expect(pack.warnings).toBe(2);
	expect(pack.entries.map((f) => f.name)).toEqual([
		'SKU.jpg',
		'sku (3).jpg',
		'sku (2).jpg',
		'photo-4.jpg'
	]);
	expect(files[1]!.name).toBe('sku.jpg');
	expect(pack.entries[1]!.blob).toBe(files[1]!.blob);
});
