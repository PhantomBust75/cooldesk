import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { parseCloudinaryUrl, privateImageUrl, signParams, uploadPrivateImage } from './cloudinary';

describe('parseCloudinaryUrl', () => {
  it('reads the key, secret and cloud name from the dashboard URL', () => {
    expect(parseCloudinaryUrl(' cloudinary://123456:s3cr-et_X@my-cloud ')).toEqual({
      cloudName: 'my-cloud',
      apiKey: '123456',
      apiSecret: 's3cr-et_X',
    });
  });

  it('rejects anything else', () => {
    expect(() => parseCloudinaryUrl('https://123:abc@demo')).toThrow('Invalid CLOUDINARY_URL format');
    expect(() => parseCloudinaryUrl('cloudinary://demo')).toThrow('Invalid CLOUDINARY_URL format');
    expect(() => parseCloudinaryUrl('not a url')).toThrow('Invalid CLOUDINARY_URL format');
  });
});

describe('signParams', () => {
  // Examples from https://cloudinary.com/documentation/authentication_signatures
  it('matches Cloudinary documented signatures', () => {
    expect(signParams({ timestamp: '1315060510' }, 'abcd')).toBe('a21ad0f63beb4de2e5575204b79ab90bffb02c10');
    expect(
      signParams(
        { timestamp: '1315060510', public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });
});

describe('privateImageUrl', () => {
  it('builds a signed, expiring link to a private image', () => {
    const config = { cloudName: 'demo', apiKey: '1234', apiSecret: 'abcd' };
    const url = new URL(
      privateImageUrl(config, 'cooldesk/a/b', 'jpg', { expiresAt: 1315064110, transformation: 'c_limit,w_480', now: 1315060510_000 }),
    );
    expect(url.origin + url.pathname).toBe('https://api.cloudinary.com/v1_1/demo/image/download');
    const signed = {
      public_id: 'cooldesk/a/b',
      format: 'jpg',
      type: 'private',
      timestamp: '1315060510',
      expires_at: '1315064110',
      transformation: 'c_limit,w_480',
    };
    for (const [key, value] of Object.entries(signed)) expect(url.searchParams.get(key)).toBe(value);
    expect(url.searchParams.get('api_key')).toBe('1234');
    expect(url.searchParams.get('signature')).toBe(signParams(signed, 'abcd'));
  });
});

describe('uploadPrivateImage', () => {
  const config = { cloudName: 'demo', apiKey: '1234', apiSecret: 'abcd' };
  const file = { buffer: Buffer.from('jpeg-bytes'), mimetype: 'image/jpeg' };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends a signed private upload', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await uploadPrivateImage(config, 'cooldesk/org/job/photo', file, () => 1315060510_000);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    const form = (init as RequestInit).body as FormData;
    expect(form.get('type')).toBe('private');
    expect(form.get('public_id')).toBe('cooldesk/org/job/photo');
    expect(form.get('timestamp')).toBe('1315060510');
    expect(form.get('api_key')).toBe('1234');
    expect(form.get('signature')).toBe(
      signParams({ public_id: 'cooldesk/org/job/photo', timestamp: '1315060510', type: 'private' }, 'abcd'),
    );
    const sent = form.get('file') as Blob;
    expect(Buffer.from(await sent.arrayBuffer()).toString()).toBe('jpeg-bytes');
  });

  it('fails when Cloudinary refuses the upload', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Invalid Signature', { status: 401 }));

    await expect(uploadPrivateImage(config, 'x', file)).rejects.toThrow('HTTP 401: Invalid Signature');
  });
});
