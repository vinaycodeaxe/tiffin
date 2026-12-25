import { expect, it } from 'vitest';
import { picked } from './file-selection';

it('reads the type from the name when the system gives none', () => {
	expect(picked(new File([], 'IMG_0001.HEIC')).type).toBe('image/heic');
	expect(picked(new File([], 'photo.heic', { type: 'image/jpeg' })).type).toBe('image/jpeg');
});
