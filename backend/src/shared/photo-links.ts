import { createHmac, timingSafeEqual } from 'crypto';

// Photos kept in Google Drive are private, so the office web app gets them through the API.
// An <img> tag cannot send a login token, so each link carries its own signature instead.
// Links never expire (the business asked for that): anyone holding one can see that photo.

function signature(secret: string, photoId: string): string {
  return createHmac('sha256', `photo-link:${secret}`).update(photoId).digest('hex');
}

export function signedPhotoUrl(baseUrl: string, secret: string, photoId: string): string {
  return `${baseUrl}/photos/${photoId}?sig=${signature(secret, photoId)}`;
}

export function isValidPhotoLink(secret: string, photoId: string, sig: string): boolean {
  const expected = Buffer.from(signature(secret, photoId), 'hex');
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
