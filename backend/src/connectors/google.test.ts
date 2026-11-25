/**
 * Unit tests for Google connectors using vi.spyOn(globalThis, 'fetch')
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GoogleAuth, MissingGoogleCredentialsError } from '../auth/google';
import { GoogleDriveConnector } from './googleDrive';
import { GoogleDocsConnector } from './googleDocs';
import { GoogleConnector } from './google';

// Mock environment variables for tests
const originalEnv = process.env;

beforeEach(() => {
  vi.resetAllMocks();
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = originalEnv;
});

describe('GoogleAuth', () => {
  it('should throw MissingGoogleCredentialsError when not configured', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REDIRECT_URI;
    
    const auth = new GoogleAuth();
    expect(auth.isConfigured()).toBe(false);
    expect(() => auth.getAuthorizationUrl('test')).toThrow(MissingGoogleCredentialsError);
  });

  it('should be configured when environment variables are set', () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8787/callback';
    
    const auth = new GoogleAuth();
    expect(auth.isConfigured()).toBe(true);
    
    const authUrl = auth.getAuthorizationUrl('test-state');
    expect(authUrl).toContain('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl).toContain('test-client-id');
    expect(authUrl).toContain('test-state');
  });

  it('should handle OAuth code exchange', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8787/callback';
    
    const mockResponse = {
      access_token: 'test-access-token',
      refresh_token: 'test-refresh-token',
      expires_in: 3600,
      scope: 'test-scope',
      token_type: 'Bearer',
    };
    
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(mockResponse), { status: 200 })
    );
    
    const auth = new GoogleAuth();
    const token = await auth.exchangeCode('test-code');
    
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://oauth2.googleapis.com/token',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      })
    );
    
    expect(token.access_token).toBe('test-access-token');
    expect(token.refresh_token).toBe('test-refresh-token');
    expect(token.obtained_at).toBeDefined();
  });

  it('should handle OAuth errors', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8787/callback';

describe('GoogleDriveConnector', () => {
  it('should throw MissingGoogleCredentialsError when not configured', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    
    const connector = new GoogleDriveConnector();
    const mockToken = { access_token: 'test-token' } as any;
    
    await expect(connector.getFile(mockToken, 'test-file-id')).rejects.toThrow(MissingGoogleCredentialsError);
  });

  it('should make authenticated API calls when configured', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    
    const mockResponse = {
      id: 'test-file-id',
      name: 'test-file.txt',
      mimeType: 'text/plain',
    };
    
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(mockResponse), { status: 200 })
    );
    
    const connector = new GoogleDriveConnector();
    const mockToken = { access_token: 'test-token' } as any;
    const file = await connector.getFile(mockToken, 'test-file-id');
    
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://www.googleapis.com/drive/v3/files/test-file-id?fields=id,name,mimeType,createdTime,modifiedTime,owners,shared,webViewLink',
      expect.objectContaining({
        headers: { 'Authorization': 'Bearer test-token' },
      })
    );
    
    expect(file.id).toBe('test-file-id');
    expect(file.name).toBe('test-file.txt');
  });

  it('should handle API errors', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'File not found' } }), { status: 404 })
    );
    
    const connector = new GoogleDriveConnector();
    const mockToken = { access_token: 'test-token' } as any;
    
    await expect(connector.getFile(mockToken, 'nonexistent-file-id')).rejects.toThrow('File not found');

describe('GoogleDocsConnector', () => {
  it('should throw MissingGoogleCredentialsError when not configured', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    
    const connector = new GoogleDocsConnector();
    const mockToken = { access_token: 'test-token' } as any;
    
    await expect(connector.getDocument(mockToken, 'test-doc-id')).rejects.toThrow(MissingGoogleCredentialsError);
  });

  it('should make authenticated API calls when configured', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    
    const mockResponse = {
      documentId: 'test-doc-id',
      title: 'Test Document',
      body: { content: [] },
    };
    
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(mockResponse), { status: 200 })
    );
    
    const connector = new GoogleDocsConnector();
    const mockToken = { access_token: 'test-token' } as any;
    const doc = await connector.getDocument(mockToken, 'test-doc-id');
    
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://docs.googleapis.com/v1/documents/test-doc-id',
      expect.objectContaining({
        headers: { 'Authorization': 'Bearer test-token' },
      })
    );
    
    expect(doc.documentId).toBe('test-doc-id');
    expect(doc.title).toBe('Test Document');
  });
});
  });

describe('GoogleConnector', () => {
  it('should detect configuration status', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    
    const connector = new GoogleConnector();
    expect(connector.isConfigured()).toBe(false);
    
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    
    const connector2 = new GoogleConnector();
    expect(connector2.isConfigured()).toBe(true);
  });

  it('should fall back to demo mode when not configured', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    
    const connector = new GoogleConnector();
    const mockToken = { access_token: 'test-token' } as any;
    const mockAction = {
      id: 'test-action',
      kind: 'doc-edit' as const,
      docId: 'test-doc',
      before: 'old',
      after: 'new',
    } as any;
    
    await expect(connector.applyAction(mockToken, mockAction)).rejects.toThrow(MissingGoogleCredentialsError);
  });

  it('should handle permission mapping correctly', () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    
    const connector = new GoogleConnector() as any; // Access private methods for testing
    
    expect(connector.mapPermissionToGoogleRole('reader')).toBe('reader');
    expect(connector.mapPermissionToGoogleRole('editor')).toBe('writer');
    expect(connector.mapPermissionToGoogleRole('owner')).toBe('owner');
    
    expect(connector.mapGoogleRoleToPermission('reader')).toBe('reader');
    expect(connector.mapGoogleRoleToPermission('writer')).toBe('editor');
    expect(connector.mapGoogleRoleToPermission('owner')).toBe('owner');
  });
});
});
    
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400 })
    );
    
    const auth = new GoogleAuth();
    await expect(auth.exchangeCode('invalid-code')).rejects.toThrow('Google OAuth failed');
  });
});