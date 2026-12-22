import { createHmac, timingSafeEqual } from 'crypto';

// Photos kept in Google Drive are private, so the office web app gets them through the API.
// An <img> tag cannot send a login token, so each link carries its own expiring signature instead.

function signature(secret: string, photoId: string, expiresAt: number): string {
  return createHmac('sha256', `photo-link:${secret}`).update(`${photoId}.${expiresAt}`).digest('hex');
}

export function signedPhotoUrl(baseUrl: string, secret: string, photoId: string, expiresAt: number): string {
  const query = new URLSearchParams({ exp: String(expiresAt), sig: signature(secret, photoId, expiresAt) });
  return `${baseUrl}/photos/${photoId}?${query.toString()}`;
}

export function isValidPhotoLink(
  secret: string,
  photoId: string,
  expiresAt: number,
  sig: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (expiresAt < nowSeconds) return false;
  const expected = Buffer.from(signature(secret, photoId, expiresAt), 'hex');
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
