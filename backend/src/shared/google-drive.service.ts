import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppConfigService } from './app-config.service';

export type GoogleDriveConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  rootFolderName: string;
};

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3';

// Job photos stored in the business's own Google Drive, signed in once with OAuth (drive.file scope):
// CoolDesk can only see the folders and files it created there. Each job gets its own folder,
// found again by the job id kept in the folder's appProperties, so renaming a customer does not split it.
@Injectable()
export class GoogleDriveService {
  private accessToken: { value: string; expiresAt: number } | null = null;
  private readonly folders = new Map<string, Promise<string>>();

  constructor(private readonly appConfig: AppConfigService) {}

  get enabled(): boolean {
    return this.appConfig.googleDrive !== undefined;
  }

  // Returns the Drive file id.
  async uploadJobPhoto(
    job: { id: string; folderName: string },
    fileName: string,
    file: { buffer: Buffer; mimetype: string },
  ): Promise<string> {
    const folderId = await this.jobFolder(job);
    const boundary = `cooldesk-${randomUUID()}`;
    const metadata = JSON.stringify({ name: fileName, parents: [folderId], mimeType: file.mimetype });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: ${file.mimetype}\r\n\r\n`),
      file.buffer,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const created = await this.request<{ id: string }>(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
      { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body },
    );
    return created.id;
  }

  async download(fileId: string): Promise<Buffer> {
    const response = await this.call(`${API}/files/${encodeURIComponent(fileId)}?alt=media`, {});
    return Buffer.from(await response.arrayBuffer());
  }

  private jobFolder(job: { id: string; folderName: string }): Promise<string> {
    return this.cached(`job:${job.id}`, async () => {
      const rootId = await this.rootFolder();
      return (
        (await this.findFolder({ cooldeskJobId: job.id }, rootId)) ??
        (await this.createFolder(job.folderName, { cooldeskJobId: job.id }, rootId))
      );
    });
  }

  private rootFolder(): Promise<string> {
    return this.cached('root', async () => {
      const name = this.config().rootFolderName;
      return (
        (await this.findFolder({ cooldeskRoot: 'photos' })) ?? (await this.createFolder(name, { cooldeskRoot: 'photos' }))
      );
    });
  }

  // Concurrent uploads for one job share a single lookup, so they cannot create two folders.
  private cached(key: string, load: () => Promise<string>): Promise<string> {
    let pending = this.folders.get(key);
    if (!pending) {
      pending = load();
      this.folders.set(key, pending);
      pending.catch(() => this.folders.delete(key));
    }
    return pending;
  }

  private async findFolder(properties: Record<string, string>, parentId?: string): Promise<string | null> {
    const conditions = [`mimeType = '${FOLDER_MIME}'`, 'trashed = false'];
    for (const [key, value] of Object.entries(properties)) {
      conditions.push(`appProperties has { key='${key}' and value='${value.replace(/'/g, "\\'")}' }`);
    }
    if (parentId) conditions.push(`'${parentId}' in parents`);
    const query = new URLSearchParams({ q: conditions.join(' and '), fields: 'files(id)', pageSize: '1' });
    const result = await this.request<{ files: { id: string }[] }>(`${API}/files?${query.toString()}`, {});
    return result.files[0]?.id ?? null;
  }

  private async createFolder(name: string, appProperties: Record<string, string>, parentId?: string): Promise<string> {
    const created = await this.request<{ id: string }>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, appProperties, ...(parentId ? { parents: [parentId] } : {}) }),
    });
    return created.id;
  }

  private async request<T>(url: string, init: RequestInit): Promise<T> {
    const response = await this.call(url, init);
    return (await response.json()) as T;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    const token = await this.token();
    const response = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      if (response.status === 401) this.accessToken = null;
      const detail = await response.text().catch(() => '');
      throw new Error(`Google Drive request failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
    }
    return response;
  }

  private async token(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) {
      return this.accessToken.value;
    }
    const config = this.config();
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!response.ok || !result.access_token) {
      // invalid_grant: the Google account withdrew CoolDesk's access, or the app went back to "Testing".
      throw new Error(`Google Drive sign-in failed: ${result.error ?? `HTTP ${response.status}`}`);
    }
    this.accessToken = { value: result.access_token, expiresAt: Date.now() + (result.expires_in ?? 3600) * 1000 };
    return this.accessToken.value;
  }

  private config(): GoogleDriveConfig {
    const config = this.appConfig.googleDrive;
    if (!config) throw new Error('Google Drive is not configured');
    return config;
  }
}
