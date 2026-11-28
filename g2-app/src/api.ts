/**
 * Veto AI — backend API client (g2-app side).
 *
 * Talks to the backend at http://localhost:8787 (override with VITE_API_URL).
 * All secrets live on the backend; this client only ever sends session tokens.
 */

import type { QueueItem } from './core';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8787';

export interface PairInitResult {
  pairingCode: string;
  expiresInSec: number;
}

export interface PairStatusResult {
  paired: boolean;
  sessionToken: string | null;
}

export interface DemoStartResult {
  sessionToken: string;
  userDomain: string;
  actions: QueueItem[];
}

export interface ActionsResult {
  actions: QueueItem[];
  lockdownActive?: boolean;
}

export interface WriteResult {
  alreadyApplied?: boolean;
  result: {
    actionId: string;
    status: 'APPROVED' | 'VETOED' | 'UNDONE';
    viewOnly?: boolean;
    undoDeadlineMs?: number;
  };
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch (err) {
    throw new ApiError('NETWORK', err instanceof Error ? err.message : 'network error', 0);
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = (body.error as { code?: string; message?: string } | undefined) ?? {};
    throw new ApiError(err.code ?? `HTTP_${res.status}`, err.message ?? res.statusText, res.status);
  }
  return body as T;
}

function authHeaders(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

export const api = {
  pairInit(): Promise<PairInitResult> {
    return request<PairInitResult>('/api/pair/init', { method: 'POST' });
  },

  pairStatus(code: string): Promise<PairStatusResult> {
    return request<PairStatusResult>(`/api/pair/status?code=${encodeURIComponent(code)}`);
  },

  demoStart(): Promise<DemoStartResult> {
    return request<DemoStartResult>('/api/demo/start', { method: 'POST' });
  },

  approve(token: string, actionId: string): Promise<WriteResult> {
    return request<WriteResult>(`/api/actions/${encodeURIComponent(actionId)}/approve`, {
      method: 'POST',
      headers: authHeaders(token),
      body: '{}',
    });
  },

  viewOnly(token: string, actionId: string): Promise<WriteResult> {
    return request<WriteResult>(`/api/actions/${encodeURIComponent(actionId)}/view-only`, {
      method: 'POST',
      headers: authHeaders(token),
      body: '{}',
    });
  },

  veto(token: string, actionId: string): Promise<WriteResult> {
    return request<WriteResult>(`/api/actions/${encodeURIComponent(actionId)}/veto`, {
      method: 'POST',
      headers: authHeaders(token),
      body: '{}',
    });
  },

  undo(token: string, actionId: string): Promise<WriteResult> {
    return request<WriteResult>(`/api/actions/${encodeURIComponent(actionId)}/undo`, {
      method: 'POST',
      headers: authHeaders(token),
      body: '{}',
    });
  },

  getActions(token: string): Promise<ActionsResult> {
    return request<ActionsResult>('/api/actions', {
      headers: authHeaders(token),
    });
  },
};
