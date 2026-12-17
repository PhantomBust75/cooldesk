import { createHash } from 'crypto';

export type CloudinaryConfig = { cloudName: string; apiKey: string; apiSecret: string };

// The CLOUDINARY_URL shown in the Cloudinary dashboard: cloudinary://<api_key>:<api_secret>@<cloud_name>
export function parseCloudinaryUrl(value: string): CloudinaryConfig {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Invalid CLOUDINARY_URL format');
  }
  if (url.protocol !== 'cloudinary:' || !url.username || !url.password || !url.hostname) {
    throw new Error('Invalid CLOUDINARY_URL format');
  }
  return {
    cloudName: url.hostname,
    apiKey: decodeURIComponent(url.username),
    apiSecret: decodeURIComponent(url.password),
  };
}

// https://cloudinary.com/documentation/authentication_signatures
export function signParams(params: Record<string, string>, apiSecret: string): string {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1').update(serialized + apiSecret).digest('hex');
}

// A signed link that shows a private image until expiresAt (Unix seconds); `transformation` can resize it.
// https://cloudinary.com/documentation/control_access_to_media (private_download_url)
export function privateImageUrl(
  config: CloudinaryConfig,
  publicId: string,
  format: string,
  options: { expiresAt: number; transformation?: string; now?: number },
): string {
  const params: Record<string, string> = {
    public_id: publicId,
    format,
    type: 'private',
    timestamp: String(Math.floor((options.now ?? Date.now()) / 1000)),
    expires_at: String(options.expiresAt),
  };
  if (options.transformation) params.transformation = options.transformation;
  const query = new URLSearchParams({ ...params, api_key: config.apiKey, signature: signParams(params, config.apiSecret) });
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/download?${query.toString()}`;
}

// Stored as a private asset: it has no public link, only signed API calls can fetch it.
export async function uploadPrivateImage(
  config: CloudinaryConfig,
  publicId: string,
  file: { buffer: Buffer; mimetype: string },
  now: () => number = Date.now,
): Promise<void> {
  const params = { public_id: publicId, timestamp: String(Math.floor(now() / 1000)), type: 'private' };
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), 'photo');
  for (const [key, value] of Object.entries(params)) form.append(key, value);
  form.append('api_key', config.apiKey);
  form.append('signature', signParams(params, config.apiSecret));

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloudinary upload failed with HTTP ${response.status}: ${detail.slice(0, 200)}`);
  }
}
