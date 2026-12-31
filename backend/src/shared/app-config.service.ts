import { readFileSync } from 'fs';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { GoogleDriveConfig } from './google-drive.service';

@Injectable()
export class AppConfigService {
  constructor(private readonly configService: ConfigService) {}

  get databaseUrl(): string {
    const raw = this.require('DATABASE_URL');
    return this.normalizeDatabaseUrl(raw);
  }

  get jwtUserSecret(): string {
    return this.require('JWT_USER_SECRET');
  }

  get jwtDealerSecret(): string {
    return this.require('JWT_DEALER_SECRET');
  }

  get jwtPlatformSecret(): string {
    return this.require('JWT_PLATFORM_SECRET');
  }

  // Where technician job photos are written when Google Drive is not set up (local development).
  get photoStorageDir(): string {
    return this.configService.get<string>('PHOTO_STORAGE_DIR') || './uploads';
  }

  // Google account whose Drive stores technician job photos in production.
  // The refresh token comes from a one-time OAuth sign-in with the drive.file scope.
  get googleDrive(): GoogleDriveConfig | undefined {
    const clientId = this.configService.get<string>('GOOGLE_DRIVE_CLIENT_ID');
    const clientSecret = this.configService.get<string>('GOOGLE_DRIVE_CLIENT_SECRET');
    const refreshToken = this.configService.get<string>('GOOGLE_DRIVE_REFRESH_TOKEN');
    if (!clientId || !clientSecret || !refreshToken) return undefined;
    return {
      clientId,
      clientSecret,
      refreshToken,
      rootFolderName: this.configService.get<string>('GOOGLE_DRIVE_FOLDER_NAME') || 'CoolDesk Photos',
    };
  }

  // Server-side Google Maps key, restricted to the Geocoding and Routes APIs. Without it,
  // address search is hidden and travel times fall back to straight-line estimates.
  get googleMapsApiKey(): string | undefined {
    return this.configService.get<string>('GOOGLE_MAPS_API_KEY') || undefined;
  }

  // Two-letter region that address search prefers, e.g. pk.
  get googleMapsRegion(): string | undefined {
    return this.configService.get<string>('GOOGLE_MAPS_REGION') || undefined;
  }

  // Public address of this API, for photo links the web app opens directly. Render sets RENDER_EXTERNAL_URL.
  get apiPublicUrl(): string {
    const value =
      this.configService.get<string>('API_PUBLIC_URL') ||
      this.configService.get<string>('RENDER_EXTERNAL_URL') ||
      `http://localhost:${this.configService.get<string>('PORT') || 3001}`;
    return value.replace(/\/+$/, '');
  }

  // Firebase service-account key, inline or as a file path. Push notifications stay off when neither is set.
  get fcmServiceAccountJson(): string | undefined {
    const inline = this.configService.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    if (inline) return inline;
    const file = this.configService.get<string>('FCM_SERVICE_ACCOUNT_FILE');
    return file ? readFileSync(file, 'utf8') : undefined;
  }

  // Web app origin that browser notifications open when clicked. Must be https, except localhost for development.
  get webAppUrl(): string | undefined {
    const value = this.configService.get<string>('WEB_APP_URL');
    if (!value) return undefined;
    try {
      const url = new URL(value);
      const isLocal = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
      return url.protocol === 'https:' || isLocal ? url.origin : undefined;
    } catch {
      return undefined;
    }
  }

  private require(key: string): string {
    const value = this.configService.get<string>(key);
    if (!value) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
    return value;
  }

  private normalizeDatabaseUrl(input: string): string {
    const value = input.trim();

    try {
      // Already valid URL.
      new URL(value);
      return value;
    } catch {
      // Attempt recovery for unescaped credentials in postgres URL.
      const match = value.match(
        /^(postgres(?:ql)?:\/\/)([^:@\/?#]+):(.+)@([^\/?#]+)(.*)$/,
      );

      if (!match) {
        throw new Error('Invalid DATABASE_URL format');
      }

      const [, scheme, username, password, hostInfo, remainder] = match;
      const normalized = `${scheme}${encodeURIComponent(username)}:${encodeURIComponent(password)}@${hostInfo}${remainder}`;

      try {
        new URL(normalized);
        return normalized;
      } catch {
        throw new Error('Invalid DATABASE_URL format');
      }
    }
  }
}
