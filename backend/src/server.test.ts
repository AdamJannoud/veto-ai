import * as http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Backend, defaultConfig } from './app';

let backend: Backend;
let server: http.Server;
let baseUrl: string;

async function start(): Promise<void> {
  backend = new Backend(defaultConfig());
  server = http.createServer((req, res) => void backend.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function stop(): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
}

async function post(path: string, body: unknown, token?: string): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function get(path: string, token?: string): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, json: await res.json() };
}

beforeEach(start);
afterEach(stop);

describe('health & CORS', () => {
  it('serves /health', async () => {
    const { status, json } = await get('/health');
    expect(status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.service).toBe('veto-ai-backend');
  });

  it('answers OPTIONS preflight with CORS headers', async () => {
    const res = await fetch(`${baseUrl}/api/demo/start`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
  });
});

describe('pairing code auth', () => {
  it('issues a 6-digit code, verifies it, and reports status', async () => {
    const init = await post('/api/pair/init', {});
    expect(init.status).toBe(201);
    expect(init.json.pairingCode).toMatch(/^\d{6}$/);

    const code = init.json.pairingCode as string;
    const verify = await post('/api/pair/verify', { code });
    expect(verify.status).toBe(200);
    expect(verify.json.sessionToken).toBeTruthy();

    const status = await get(`/api/pair/status?code=${code}`);
    expect(status.json.paired).toBe(true);
    expect(status.json.sessionToken).toBe(verify.json.sessionToken);
  });

  it('rejects a wrong code with 401', async () => {
    await post('/api/pair/init', {});
    const verify = await post('/api/pair/verify', { code: '000000' });
    expect(verify.status).toBe(401);
    expect(verify.json.error.code).toBe('INVALID_CODE');
  });

  it('rate-limits after 10 failed attempts (HTTP 429)', async () => {
    await post('/api/pair/init', {});
    for (let i = 0; i < 10; i++) {
      const r = await post('/api/pair/verify', { code: '999999' });
      expect(r.status).toBe(401);
    }
    // 11th attempt is locked out, even with a plausible code.
    const locked = await post('/api/pair/verify', { code: '123456' });
    expect(locked.status).toBe(429);
    expect(locked.json.error.code).toBe('RATE_LIMITED');
  });
});

describe('demo sandbox end-to-end', () => {
  it('seeds 5 firewall-analyzed actions', async () => {
    const { status, json } = await post('/api/demo/start', {});
    expect(status).toBe(200);
    expect(json.sessionToken).toBeTruthy();
    expect(json.actions).toHaveLength(5);

    const ext = json.actions.find((a: any) => a.id === 'demo-ext-share-002');
    expect(ext.risk).toBe('HIGH');
    expect(ext.externalWrite).toBe(true);
    expect(ext.tags).toContain('EXT!');

    const pii = json.actions.find((a: any) => a.id === 'demo-pii-003');
    expect(pii.tags).toContain('PII!');

    const safe = json.actions.find((a: any) => a.id === 'demo-safe-edit-001');
    expect(safe.risk).toBe('LOW');
    expect(safe.tags).toEqual([]);
  });

  it('approves a safe edit, applies it, and prevents double-write', async () => {
    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    const docBefore = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.content;

    const first = await post('/api/actions/demo-safe-edit-001/approve', { token }, token);
    expect(first.status).toBe(200);
    expect(first.json.result.status).toBe('APPROVED');
    expect(first.json.alreadyApplied).toBeUndefined();

    const docAfter = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.content;
    expect(docAfter).toContain('Revenue grew 18% YoY');
    expect(docAfter).not.toBe(docBefore);

    // Duplicate tap => cached result, no double-write.
    const dup = await post('/api/actions/demo-safe-edit-001/approve', { token }, token);
    expect(dup.status).toBe(200);
    expect(dup.json.alreadyApplied).toBe(true);
    const docFinal = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.content;
    expect(docFinal).toBe(docAfter);
  });

  it('vetoes the external share without writing', async () => {
    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    const r = await post('/api/actions/demo-ext-share-002/veto', { token }, token);
    expect(r.status).toBe(200);
    expect(r.json.result.status).toBe('VETOED');

    const perms = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.permissions;
    expect(perms['rami@client.com']).toBeUndefined();
  });

  it('applies view-only as a reader downgrade', async () => {
    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    const r = await post('/api/actions/demo-ext-share-002/view-only', { token }, token);
    expect(r.status).toBe(200);
    expect(r.json.result.viewOnly).toBe(true);

    const perms = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.permissions;
    expect(perms['rami@client.com']).toBe('reader');
  });

  it('undoes an approved write within the window', async () => {
    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    await post('/api/actions/demo-safe-edit-001/approve', { token }, token);
    const docApproved = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.content;
    expect(docApproved).toContain('Revenue grew 18% YoY');

    const undo = await post('/api/actions/demo-safe-edit-001/undo', { token }, token);
    expect(undo.status).toBe(200);
    expect(undo.json.result.status).toBe('UNDONE');

    const docReverted = backend.sandboxState().docs.find((d) => d.id === 'q4-proposal')!.content;
    expect(docReverted).toContain('Revenue grew 12% YoY');
    expect(docReverted).not.toContain('Revenue grew 18% YoY');
  });

  it('expires undo after the 60-second window', async () => {
    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    await post('/api/actions/demo-safe-edit-001/approve', { token }, token);
    const record = backend.record('demo-safe-edit-001')!;
    record.undoDeadlineMs = Date.now() - 1; // simulate expiry

    const undo = await post('/api/actions/demo-safe-edit-001/undo', { token }, token);
    expect(undo.status).toBe(410);
    expect(undo.json.error.code).toBe('UNDO_EXPIRED');
  });

  it('enforces the daily write cap (429)', async () => {
    // Fresh backend with a 1-write/day cap.
    await stop();
    backend = new Backend({ ...defaultConfig(), maxWritesPerDay: 1 });
    server = http.createServer((req, res) => void backend.handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const start = await post('/api/demo/start', {});
    const token = start.json.sessionToken as string;

    const first = await post('/api/actions/demo-safe-edit-001/approve', { token }, token);
    expect(first.status).toBe(200);

    const second = await post('/api/actions/demo-slack-004/approve', { token }, token);
    expect(second.status).toBe(429);
    expect(second.json.error.code).toBe('DAILY_LIMIT_REACHED');
  });

  it('requires a valid session token', async () => {
    const r = await post('/api/actions/demo-safe-edit-001/approve', { token: 'bad' });
    expect(r.status).toBe(401);
  });
});
