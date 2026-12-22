import { describe, expect, it } from '@jest/globals';
import { isValidPhotoLink, signedPhotoUrl } from './photo-links';

describe('photo links', () => {
  const secret = 'test-secret';
  const photoId = '6f1c2b1e-4a7d-4c55-9d2a-1b2c3d4e5f60';

  function sigOf(url: string): string {
    return new URL(url).searchParams.get('sig') ?? '';
  }

  it('builds a lasting link on the API address that its own signature validates', () => {
    const url = signedPhotoUrl('https://api.example.com', secret, photoId);
    expect(url).toMatch(new RegExp(`^https://api\\.example\\.com/photos/${photoId}\\?sig=[0-9a-f]{64}$`));
    expect(isValidPhotoLink(secret, photoId, sigOf(url))).toBe(true);
    expect(signedPhotoUrl('https://api.example.com', secret, photoId)).toBe(url);
  });

  it('refuses a signature made for another photo or with another secret', () => {
    const sig = sigOf(signedPhotoUrl('https://api.example.com', secret, photoId));
    expect(isValidPhotoLink(secret, '00000000-0000-4000-8000-000000000000', sig)).toBe(false);
    expect(isValidPhotoLink('other-secret', photoId, sig)).toBe(false);
    expect(isValidPhotoLink(secret, photoId, 'abc')).toBe(false);
  });
});
