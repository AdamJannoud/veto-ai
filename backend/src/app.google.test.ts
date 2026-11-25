/**
 * Unit tests for Google-related app endpoints
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import { Backend } from './app';

// Mock environment variables for tests
const originalEnv = process.env;

beforeEach(() => {
  vi.resetAllMocks();
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = originalEnv;
});

describe('Google Dashboard Endpoints', () => {
  it('should return Google configuration status', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8787/callback';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    
    const backend = new Backend();
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      headersSent: false,
    } as unknown as http.ServerResponse;
    
    await backend['handleDashboardConfig'](mockRes);
    
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'application/json; charset=utf-8',
    });
    
    const responseBody = JSON.parse((mockRes.end as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(responseBody.googleConfigured).toBe(true);
    expect(responseBody.openRouterConfigured).toBe(true);
    expect(responseBody.userDomain).toBe('veto-ai.com');
  });

  it('should handle Google OAuth initiation when configured', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8787/callback';
    
    const backend = new Backend();
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      headersSent: false,
    } as unknown as http.ServerResponse;
    
    const mockReq = {
      url: '/api/auth/google',
    } as unknown as http.IncomingMessage;
    
    await backend['handleGoogleAuthInit'](mockRes, mockReq);
    
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'application/json; charset=utf-8',
    });
    
    const responseBody = JSON.parse((mockRes.end as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(responseBody.authUrl).toContain('https://accounts.google.com');
    expect(responseBody.state).toBeDefined();
  });

  it('should return 501 when Google OAuth is not configured', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    
    const backend = new Backend();
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      headersSent: false,
    } as unknown as http.ServerResponse;
    
    const mockReq = {
      url: '/api/auth/google',
    } as unknown as http.IncomingMessage;
    
    await backend['handleGoogleAuthInit'](mockRes, mockReq);
    
    expect(mockRes.writeHead).toHaveBeenCalledWith(501, {
      'Content-Type': 'application/json; charset=utf-8',
    });
    
    const responseBody = JSON.parse((mockRes.end as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(responseBody.error.code).toBe('NOT_CONFIGURED');
    expect(responseBody.error.message).toBe('Google OAuth not configured');
  });

  it('should handle dashboard actions endpoint', async () => {
    const backend = new Backend();
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      headersSent: false,
    } as unknown as http.ServerResponse;
    
    const mockReq = {
      url: '/api/dashboard/actions?token=demo-token',
      headers: {},
    } as unknown as http.IncomingMessage;
    
    // Mock the pairing manager to return true for demo token
    vi.spyOn(backend.pairing, 'hasSession').mockReturnValue(true);
    
    await backend['handleDashboardActions'](mockRes, mockReq);
    
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'application/json; charset=utf-8',
    });
    
    const responseBody = JSON.parse((mockRes.end as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(Array.isArray(responseBody.actions)).toBe(true);
  });

  it('should handle dashboard audit endpoint', async () => {
    const backend = new Backend();
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      headersSent: false,
    } as unknown as http.ServerResponse;
    
    const mockReq = {
      url: '/api/dashboard/audit?token=demo-token&limit=10',
      headers: {},
    } as unknown as http.IncomingMessage;
    
    // Mock the pairing manager to return true for demo token
    vi.spyOn(backend.pairing, 'hasSession').mockReturnValue(true);
    
    await backend['handleDashboardAudit'](mockRes, mockReq);
    
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'application/json; charset=utf-8',
    });
    
    const responseBody = JSON.parse((mockRes.end as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(Array.isArray(responseBody.actions)).toBe(true);
    expect(responseBody.total).toBeDefined();
    expect(responseBody.pending).toBeDefined();
  });
});