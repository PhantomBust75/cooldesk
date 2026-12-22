import { describe, expect, it } from '@jest/globals';
import { isValidPhotoLink, signedPhotoUrl } from './photo-links';

describe('photo links', () => {
  const secret = 'test-secret';
  const photoId = '6f1c2b1e-4a7d-4c55-9d2a-1b2c3d4e5f60';
  const now = 1_800_000_000;

  function sigOf(url: string): string {
    return new URL(url).searchParams.get('sig') ?? '';
  }

  it('builds a link on the API address that its own signature validates', () => {
    const url = signedPhotoUrl('https://api.example.com', secret, photoId, now + 3600);
    expect(url.startsWith(`https://api.example.com/photos/${photoId}?exp=${now + 3600}&sig=`)).toBe(true);
    expect(isValidPhotoLink(secret, photoId, now + 3600, sigOf(url), now)).toBe(true);
  });

  it('refuses an expired link', () => {
    const url = signedPhotoUrl('https://api.example.com', secret, photoId, now - 1);
    expect(isValidPhotoLink(secret, photoId, now - 1, sigOf(url), now)).toBe(false);
  });

  it('refuses a signature made for another photo, another expiry or another secret', () => {
    const sig = sigOf(signedPhotoUrl('https://api.example.com', secret, photoId, now + 3600));
    expect(isValidPhotoLink(secret, '00000000-0000-4000-8000-000000000000', now + 3600, sig, now)).toBe(false);
    expect(isValidPhotoLink(secret, photoId, now + 7200, sig, now)).toBe(false);
    expect(isValidPhotoLink('other-secret', photoId, now + 3600, sig, now)).toBe(false);
  });
});
