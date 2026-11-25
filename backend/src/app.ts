/**
 * Veto AI backend — application logic (routing + CORS + pairing + firewall + demo).
 *
 * Built on Node's built-in `http` module with zero runtime dependencies. The
 * `Backend` class is testable in isolation and is wrapped by `server.ts`.
 */

import * as http from 'node:http';
import * as crypto from 'node:crypto';
import type { ActionRecord, Permission } from './types';
import { PairingManager } from './auth/pairing';
import { DailyWriteLimiter } from './firewall/limits';
import { DemoSandbox, DEMO_USER_DOMAIN } from './demo/sandbox';
import { planActions, PlannerInput, DailyLlmLimiter } from './planner';
import { transcribePcm, MissingGroqApiKeyError, WhisperConfig } from './audio';

export const UNDO_WINDOW_MS = 60_000;

export interface BackendConfig {
  userDomain: string;
  maxWritesPerDay: number;
  corsOrigins: string[];
  maxLlmCallsPerDay?: number;
}

function defaultCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:8787';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function defaultConfig(): BackendConfig {
  return {
    userDomain: process.env.USER_DOMAIN ?? DEMO_USER_DOMAIN,
    maxWritesPerDay: Number(process.env.MAX_WRITES_PER_DAY ?? 20),
    corsOrigins: defaultCorsOrigins(),
    maxLlmCallsPerDay: Number(process.env.MAX_LLM_CALLS_PER_DAY ?? 200),
  };
}

/** Public projection consumed by g2-app (mirrors its QueueItem contract). */
export function toPublicAction(r: ActionRecord): Record<string, unknown> {
  return {
    id: r.id,
    title: r.title,
    agentName: r.agentName,
    permission: r.permission,
    recipientEmail: r.recipientEmail,
    risk: r.risk,
    externalWrite: r.externalWrite,
    tags: r.tags,
    before: r.before,
    after: r.after,
    quotedFileContent: r.quotedFileContent,
    status: r.status,
    createdAt: r.createdAt,
  };
}

export class Backend {
  readonly pairing = new PairingManager();
  readonly writes: DailyWriteLimiter;
  readonly llm: DailyLlmLimiter;
  private sandbox = new DemoSandbox();
  private records = new Map<string, ActionRecord>();
  private readonly corsOrigins: string[];
  private readonly userDomain: string;
  private readonly maxLlmCallsPerDay: number;

  constructor(config: BackendConfig = defaultConfig()) {
    this.corsOrigins = config.corsOrigins;
    this.userDomain = config.userDomain;
    this.maxLlmCallsPerDay = config.maxLlmCallsPerDay ?? 200;
    this.writes = new DailyWriteLimiter(config.maxWritesPerDay);
    this.llm = new DailyLlmLimiter(this.maxLlmCallsPerDay);
  }

  // -- CORS -----------------------------------------------------------------

  private applyCors(req: http.IncomingMessage, res: http.ServerResponse): void {
    const origin = req.headers.origin;
    const allowed = origin && (this.corsOrigins.includes(origin) || origin === 'null');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin as string);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  // -- HTTP helpers ---------------------------------------------------------

  private send(res: http.ServerResponse, status: number, body: unknown): void {
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify(body));
  }

  private error(res: http.ServerResponse, status: number, code: string, message: string): void {
    this.send(res, status, { error: { code, message } });
  }

  private token(req: http.IncomingMessage): string | null {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim() || null;
    const url = new URL(req.url ?? '/', 'http://localhost');
    return url.searchParams.get('token');
  }

  // -- Entry point ----------------------------------------------------------

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    try {
      if (method === 'GET' && path === '/health') {
        this.send(res, 200, { ok: true, service: 'veto-ai-backend', version: '0.1.0', time: Date.now() });
        return;
      }

      if (method === 'POST' && path === '/api/audio/transcribe') {
        await this.handleAudioTranscribe(res, req);
        return;
      }

      if (method === 'POST' && path === '/api/planner/plan') {
        await this.handlePlannerPlan(res, req);
        return;
      }

      if (method === 'POST' && path === '/api/pair/init') {
        const out = this.pairing.init();
        this.send(res, 201, out);
        return;
      }

      if (method === 'POST' && path === '/api/pair/verify') {
        const body = await readJson(req);
        const code = String(body.code ?? '').trim();
        const ip = clientIp(req);
        const result = this.pairing.verify(code, ip);
        if (!result.ok) {
          if (result.reason === 'RATE_LIMITED') {
            this.error(res, 429, 'RATE_LIMITED', 'Too many failed attempts. Try again in one hour.');
          } else {
            this.error(res, 401, result.reason ?? 'INVALID_CODE', 'Pairing code rejected.');
          }
          return;
        }
        this.send(res, 200, { sessionToken: result.sessionToken });
        return;
      }

      if (method === 'GET' && path === '/api/pair/status') {
        const code = url.searchParams.get('code') ?? '';
        this.send(res, 200, this.pairing.status(code));
        return;
      }

      if (method === 'POST' && path === '/api/demo/start') {
        this.sandbox = new DemoSandbox();
        this.records.clear();
        const records = this.sandbox.buildRecords();
        for (const r of records) this.records.set(r.id, r);
        const sessionToken = `demo_${cryptoRandomHex(24)}`;
        this.pairing.registerSession(sessionToken, 'demo');
        this.send(res, 200, {
          sessionToken,
          userDomain: this.userDomain,
          actions: records.map(toPublicAction),
        });
        return;
      }

      if (method === 'GET' && path === '/api/actions') {
        const token = this.token(req);
        if (!token || !this.pairing.hasSession(token)) {
          this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
          return;
        }
        this.send(res, 200, { actions: [...this.records.values()].map(toPublicAction) });
        return;
      }

      const actionMatch = path.match(/^\/api\/actions\/([^/]+)\/(approve|veto|view-only|undo)$/);
      if (actionMatch && method === 'POST') {
        await this.handleAction(res, req, actionMatch[1], actionMatch[2]);
        return;
      }

      this.error(res, 404, 'NOT_FOUND', `No route for ${method} ${path}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal error';
      this.error(res, 500, 'INTERNAL', message);
    }
  }

  private async handleAction(
    res: http.ServerResponse,
    req: http.IncomingMessage,
    actionId: string,
    verb: string,
  ): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    const record = this.records.get(actionId);
    if (!record) {
      this.error(res, 404, 'NOT_FOUND', `No action ${actionId}`);
      return;
    }

    const now = Date.now();

    if (verb === 'approve' || verb === 'view-only') {
      if (record.status === 'APPROVED') {
        this.send(res, 200, {
          alreadyApplied: true,
          result: { actionId: record.id, status: record.status, undoDeadlineMs: record.undoDeadlineMs },
        });
        return;
      }
      if (record.status === 'VETOED') {
        this.error(res, 409, 'CONFLICT', 'Action was already vetoed.');
        return;
      }

      const limit = this.writes.tryConsume(now);
      if (!limit.allowed) {
        this.error(res, 429, 'DAILY_LIMIT_REACHED', `Daily write limit (${limit.limit}) reached.`);
        return;
      }

      const effective: ActionRecord =
        verb === 'view-only'
          ? { ...record, permission: 'reader' as Permission }
          : record;

      const applied = this.sandbox.apply(effective);
      if (!applied) {
        this.error(res, 422, 'UNPROCESSABLE', 'Write could not be applied to the sandbox target.');
        return;
      }

      record.status = 'APPROVED';
      record.applied = true;
      record.approvedAt = now;
      record.undoDeadlineMs = now + UNDO_WINDOW_MS;
      this.send(res, 200, {
        result: { actionId: record.id, status: record.status, viewOnly: verb === 'view-only', undoDeadlineMs: record.undoDeadlineMs },
      });
      return;
    }

    if (verb === 'veto') {
      if (record.status === 'VETOED') {
        this.send(res, 200, { alreadyApplied: true, result: { actionId: record.id, status: record.status } });
        return;
      }
      if (record.status === 'APPROVED') {
        this.error(res, 409, 'CONFLICT', 'Action was already approved.');
        return;
      }
      record.status = 'VETOED';
      this.send(res, 200, { result: { actionId: record.id, status: record.status } });
      return;
    }

    if (verb === 'undo') {
      if (record.status !== 'APPROVED') {
        this.error(res, 409, 'CONFLICT', 'Only approved actions can be undone.');
        return;
      }
      if (record.undoDeadlineMs === undefined || now > record.undoDeadlineMs) {
        this.error(res, 410, 'UNDO_EXPIRED', 'The 60-second undo window has expired.');
        return;
      }
      const undone = this.sandbox.undo(record.id);
      if (!undone) {
        this.error(res, 422, 'UNPROCESSABLE', 'No snapshot available to revert.');
        return;
      }
      record.status = 'UNDONE';
      record.applied = false;
      this.send(res, 200, { result: { actionId: record.id, status: record.status } });
      return;
    }

    this.error(res, 400, 'BAD_REQUEST', `Unknown action verb ${verb}`);
  }

  /** Handle PCM audio transcription via Whisper. */
  private async handleAudioTranscribe(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    try {
      const body = await readJson(req);
      const pcmBase64 = String(body.pcm ?? '');
      
      if (!pcmBase64) {
        this.error(res, 400, 'BAD_REQUEST', 'Missing PCM data');
        return;
      }

      const pcmBuffer = Buffer.from(pcmBase64, 'base64');
      
      const whisperConfig: WhisperConfig = {
        apiKey: process.env.GROQ_API_KEY ?? '',
        model: process.env.GROQ_STT_MODEL || process.env.WHISPER_MODEL || 'whisper-large-v3-turbo',
        baseUrl: process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1',
      };

      try {
        const result = await transcribePcm(pcmBuffer, whisperConfig);
        this.send(res, 200, { text: result.text, model: result.model });
      } catch (err) {
        if (err instanceof MissingGroqApiKeyError) {
          this.error(res, 501, 'NOT_IMPLEMENTED', 'Audio transcription not configured');
        } else {
          this.error(res, 500, 'TRANSCRIPTION_FAILED', err instanceof Error ? err.message : 'Transcription failed');
        }
      }
    } catch (err) {
      this.error(res, 400, 'BAD_REQUEST', 'Invalid request body');
    }
  }

  /** Handle OpenRouter planner requests. */
  private async handlePlannerPlan(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    try {
      const body = await readJson(req) as PlannerInput;
      
      const openRouterConfig = {
        apiKey: process.env.OPENROUTER_API_KEY ?? '',
        model: process.env.OPENROUTER_MODEL ?? 'openai/gpt-4o-mini',
        baseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
        userDomain: this.userDomain,
        maxLlmCallsPerDay: this.maxLlmCallsPerDay,
      };

      const result = await planActions(body, openRouterConfig, { 
        limiter: this.llm,
      });

      this.send(res, 200, result);
    } catch (err) {
      this.error(res, 500, 'PLANNER_FAILED', err instanceof Error ? err.message : 'Planner failed');
    }
  }

  /** Snapshot the sandbox state (for verification / audit). */
  sandboxState(): ReturnType<DemoSandbox['state']> {
    return this.sandbox.state();
  }

  record(actionId: string): ActionRecord | undefined {
    return this.records.get(actionId);
  }
}

// -- shared helpers ----------------------------------------------------------

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data) as Record<string, unknown>);
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  return req.socket.remoteAddress ?? 'unknown';
}

function cryptoRandomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}
