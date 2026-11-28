/**
 * Google OAuth 2.0 authentication and token management.
 * 
 * Handles:
 * - OAuth code exchange for tokens
 * - Token refresh
 * - Storing tokens securely (backend-only)
 * - Missing credential fallback (HTTP 501)
 */

export interface GoogleToken {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  token_type: 'Bearer';
  obtained_at: number;
}

export interface GoogleUserInfo {
  email: string;
  name: string;
  picture?: string;
  hd?: string;
}

export class MissingGoogleCredentialsError extends Error {
  constructor() {
    super('Google OAuth not configured');
    this.name = 'MissingGoogleCredentialsError';
  }
}

export class GoogleAuthError extends Error {
  constructor(message: string, public readonly code: string = 'GOOGLE_AUTH_ERROR') {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

export class GoogleAuth {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  
  constructor() {
    this.clientId = process.env.GOOGLE_CLIENT_ID ?? '';
    this.clientSecret = process.env.GOOGLE_CLIENT_SECRET ?? '';
    this.redirectUri = process.env.GOOGLE_REDIRECT_URI ?? '';
    
    if (!this.clientId || !this.clientSecret || !this.redirectUri) {
      // This is expected in demo mode - we'll handle it gracefully
    }
  }

  /** Check if Google OAuth is configured */
  isConfigured(): boolean {
    return !!this.clientId && !!this.clientSecret && !!this.redirectUri;
  }

  /** Get OAuth authorization URL */
  getAuthorizationUrl(state: string, scopes: string[] = [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/documents',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
  ]): string {
    if (!this.isConfigured()) {
      throw new MissingGoogleCredentialsError();
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      state,
      access_type: 'offline',
      prompt: 'consent',
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  /** Exchange authorization code for tokens */
  async exchangeCode(code: string): Promise<GoogleToken> {
    if (!this.isConfigured()) {
      throw new MissingGoogleCredentialsError();
    }

    const response = await globalThis.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { error?: string; error_description?: string };
      throw new GoogleAuthError(
        error.error_description || `Google OAuth failed: ${response.status}`,
        error.error
      );
    }

    const tokenData = await response.json() as GoogleToken;
    return {
      ...tokenData,
      obtained_at: Date.now(),
    };
  }

  /** Refresh an access token */
  async refreshToken(refreshToken: string): Promise<GoogleToken> {
    if (!this.isConfigured()) {
      throw new MissingGoogleCredentialsError();
    }

    const response = await globalThis.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        grant_type: 'refresh_token',
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { error?: string; error_description?: string };
      throw new GoogleAuthError(
        error.error_description || `Google token refresh failed: ${response.status}`,
        error.error
      );
    }

    const tokenData = await response.json() as GoogleToken;
    return {
      ...tokenData,
      refresh_token: refreshToken, // Google doesn't return refresh_token on refresh
      obtained_at: Date.now(),
    };
  }

  /** Get user info from Google API */
  async getUserInfo(accessToken: string): Promise<GoogleUserInfo> {
    const response = await globalThis.fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw new GoogleAuthError(`Failed to get user info: ${response.status}`);
    }

    return (await response.json()) as GoogleUserInfo;
  }

  /** Check if token is expired */
  isTokenExpired(token: GoogleToken): boolean {
    const expiryTime = token.obtained_at + (token.expires_in * 1000);
    return Date.now() >= expiryTime - 60000; // 1 minute buffer
  }
}