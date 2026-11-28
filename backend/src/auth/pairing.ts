/**
 * Pairing-code authentication (No WebView OAuth).
 *
 * A 6-digit code is issued to the glasses (`POST /api/pair/init`), the user
 * opens the external dashboard, enters the code and connects Google/Slack
 * (Step 4). Verification is strictly rate-limited: max 10 failed attempts per
 * hour per IP -> HTTP 429.
 */

import * as crypto from 'node:crypto';
import type { SessionInfo } from '../types';

export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_FAILED_ATTEMPTS_PER_HOUR = 10;
const RATE_WINDOW_MS = 60 * 60 * 1000;

export interface PairingEntry {
  code: string;
  state: 'PENDING' | 'PAIRED';
  sessionToken: string | null;
  createdAt: number;
  expiresAt: number;
}

export interface VerifyResult {
  ok: boolean;
  reason?: 'INVALID_CODE' | 'EXPIRED' | 'RATE_LIMITED' | 'ALREADY_PAIRED';
  sessionToken?: string;
  attemptsRemaining?: number;
}

export class RateLimiter {
  private failures = new Map<string, { count: number; windowStart: number }>();

  /** True when the key has exhausted its failed-attempt budget this hour. */
  isLocked(key: string): boolean {
    const current = this.failures.get(key);
    if (!current) return false;
    if (Date.now() - current.windowStart >= RATE_WINDOW_MS) return false;
    return current.count >= MAX_FAILED_ATTEMPTS_PER_HOUR;
  }

  /** Record one failed attempt for a key; returns whether more are allowed. */
  recordFailure(key: string): { allowed: boolean; remaining: number } {
    const now = Date.now();
    const current = this.failures.get(key);
    if (!current || now - current.windowStart >= RATE_WINDOW_MS) {
      this.failures.set(key, { count: 1, windowStart: now });
      return { allowed: true, remaining: MAX_FAILED_ATTEMPTS_PER_HOUR - 1 };
    }
    current.count += 1;
    const remaining = MAX_FAILED_ATTEMPTS_PER_HOUR - current.count;
    return { allowed: current.count <= MAX_FAILED_ATTEMPTS_PER_HOUR, remaining: Math.max(0, remaining) };
  }

  /** Clear failures for a key (after a successful verification). */
  reset(key: string): void {
    this.failures.delete(key);
  }
}

export function generatePairingCode(): string {
  // crypto-random 6-digit code.
  const n = crypto.randomInt(0, 1_000_000);
  return String(n).padStart(6, '0');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export class PairingManager {
  private entries = new Map<string, PairingEntry>();
  private sessions = new Map<string, SessionInfo>();
  private limiter = new RateLimiter();

  init(): { pairingCode: string; expiresInSec: number } {
    const code = generatePairingCode();
    const now = Date.now();
    this.entries.set(code, {
      code,
      state: 'PENDING',
      sessionToken: null,
      createdAt: now,
      expiresAt: now + PAIRING_CODE_TTL_MS,
    });
    return { pairingCode: code, expiresInSec: PAIRING_CODE_TTL_MS / 1000 };
  }

  /** Verify a code from a given IP (rate-limited on failure). */
  verify(code: string, ip: string): VerifyResult {
    // Lock out exhausted IPs before touching any code (brute-force protection).
    if (this.limiter.isLocked(ip)) {
      return { ok: false, reason: 'RATE_LIMITED', attemptsRemaining: 0 };
    }

    const entry = this.entries.get(code.trim());
    if (!entry) {
      const r = this.limiter.recordFailure(ip);
      return r.allowed
        ? { ok: false, reason: 'INVALID_CODE', attemptsRemaining: r.remaining }
        : { ok: false, reason: 'RATE_LIMITED', attemptsRemaining: 0 };
    }
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(code);
      const r = this.limiter.recordFailure(ip);
      return r.allowed
        ? { ok: false, reason: 'EXPIRED', attemptsRemaining: r.remaining }
        : { ok: false, reason: 'RATE_LIMITED', attemptsRemaining: 0 };
    }
    if (entry.state === 'PAIRED' && entry.sessionToken) {
      this.limiter.reset(ip);
      return { ok: true, sessionToken: entry.sessionToken };
    }

    const sessionToken = generateSessionToken();
    entry.state = 'PAIRED';
    entry.sessionToken = sessionToken;
    this.sessions.set(sessionToken, { token: sessionToken, createdAt: Date.now(), origin: 'pair' });
    this.limiter.reset(ip);
    return { ok: true, sessionToken };
  }

  status(code: string): { paired: boolean; sessionToken: string | null } {
    const entry = this.entries.get(code.trim());
    if (!entry) return { paired: false, sessionToken: null };
    return { paired: entry.state === 'PAIRED', sessionToken: entry.sessionToken };
  }

  /** Register a session token (demo + pair origins). */
  registerSession(token: string, origin: SessionInfo['origin']): void {
    this.sessions.set(token, { token, createdAt: Date.now(), origin });
  }

  hasSession(token: string): boolean {
    return this.sessions.has(token);
  }

  getSessions(): Map<string, SessionInfo> {
    return this.sessions;
  }

  /** Revoke/delete a session token from the internal store. */
  revokeSession(sessionToken: string): boolean {
    return this.sessions.delete(sessionToken);
  }
}
