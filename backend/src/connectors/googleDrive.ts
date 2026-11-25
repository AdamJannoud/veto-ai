/**
 * Google Drive v3 API connector.
 * 
 * Uses native globalThis.fetch with proper error handling and missing credential fallbacks.
 */

import type { GoogleToken } from '../auth/google';
import { MissingGoogleCredentialsError } from '../auth/google';

export interface GoogleDriveFile {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
  modifiedTime: string;
  owners: Array<{ emailAddress: string }>;
  shared: boolean;
  webViewLink: string;
}

export interface GoogleDrivePermission {
  id: string;
  type: 'user' | 'group' | 'domain' | 'anyone';
  role: 'reader' | 'commenter' | 'writer' | 'fileOrganizer' | 'organizer' | 'owner';
  emailAddress?: string;
  domain?: string;
  displayName?: string;
  deleted?: boolean;
}

export interface GoogleDriveError {
  error: {
    code: number;
    message: string;
    errors: Array<{ message: string; domain: string; reason: string }>;
  };
}

export class GoogleDriveConnector {
  private readonly baseUrl = 'https://www.googleapis.com/drive/v3';

  constructor() {}

  private async authenticatedFetch(token: GoogleToken, url: string, options: RequestInit = {}): Promise<Response> {
    if (!process.env.GOOGLE_CLIENT_ID) {
      throw new MissingGoogleCredentialsError();
    }

    const accessToken = await this.ensureValidToken(token);
    
    const response = await globalThis.fetch(url, {
      ...options,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    return response;
  }

  private async ensureValidToken(token: GoogleToken): Promise<string> {
    // Token refresh would be handled by the auth system, not here
    return token.access_token;
  }

  /** Get file metadata */
  async getFile(token: GoogleToken, fileId: string): Promise<GoogleDriveFile> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}?fields=id,name,mimeType,createdTime,modifiedTime,owners,shared,webViewLink`
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }

    return (await response.json()) as GoogleDriveFile;
  }

  /** Get file content */
  async getFileContent(token: GoogleToken, fileId: string): Promise<string> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}?alt=media`,
      { headers: { 'Accept': 'text/plain' } }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }

    return response.text();
  }

  /** Update file content */
  async updateFileContent(token: GoogleToken, fileId: string, content: string): Promise<GoogleDriveFile> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'text/plain',
        },
        body: content,
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }

    return (await response.json()) as GoogleDriveFile;
  }

  /** List permissions for a file */
  async listPermissions(token: GoogleToken, fileId: string): Promise<GoogleDrivePermission[]> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}/permissions`
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json() as { permissions?: GoogleDrivePermission[] };
    return data.permissions || [];
  }

  /** Create a new permission (share file) */
  async createPermission(
    token: GoogleToken, 
    fileId: string, 
    permission: Omit<GoogleDrivePermission, 'id'> & { emailAddress: string }
  ): Promise<GoogleDrivePermission> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}/permissions`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'user',
          role: permission.role,
          emailAddress: permission.emailAddress,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }

    return (await response.json()) as GoogleDrivePermission;
  }

  /** Delete a permission (unshare file) */
  async deletePermission(token: GoogleToken, fileId: string, permissionId: string): Promise<void> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/files/${fileId}/permissions/${permissionId}`,
      { method: 'DELETE' }
    );

    if (!response.ok && response.status !== 404) {
      const error = await response.json().catch(() => ({})) as GoogleDriveError;
      throw new Error(`Google Drive API error: ${error.error?.message || response.statusText}`);
    }
  }

  /** Demo fallback - returns mock data when credentials are missing */
  async demoFallback<T>(operation: string, mockData: T): Promise<T> {
    if (!process.env.GOOGLE_CLIENT_ID) {
      // eslint-disable-next-line no-console
      console.log(`[DEMO] Google Drive ${operation} - returning mock data`);
      return mockData;
    }
    throw new MissingGoogleCredentialsError();
  }
}