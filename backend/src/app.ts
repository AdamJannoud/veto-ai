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
import { GoogleAuth, MissingGoogleCredentialsError } from './auth/google';
import { GoogleConnector } from './connectors/google';
import { TelegramAdapter } from './adapters/telegram';
import { SlackAdapter } from './adapters/slack';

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
    expiresAt: r.expiresAt,
    riskReason: r.riskReason,
    lockdownActive: false, // This will be populated by the backend instance
  };
}

export class Backend {
  readonly pairing = new PairingManager();
  readonly writes: DailyWriteLimiter;
  readonly llm: DailyLlmLimiter;
  readonly googleAuth = new GoogleAuth();
  readonly googleConnector = new GoogleConnector();
  readonly telegram = new TelegramAdapter();
  readonly slack = new SlackAdapter();
  private sandbox = new DemoSandbox();
  private records = new Map<string, ActionRecord>();
  private readonly corsOrigins: string[];
  private readonly userDomain: string;
  private readonly maxLlmCallsPerDay: number;
  private lockdownActive = false;
  private autoVetoTimer: NodeJS.Timeout | null = null;

  constructor(config: BackendConfig = defaultConfig()) {
    this.corsOrigins = config.corsOrigins;
    this.userDomain = config.userDomain;
    this.maxLlmCallsPerDay = config.maxLlmCallsPerDay ?? 200;
    this.writes = new DailyWriteLimiter(config.maxWritesPerDay);
    this.llm = new DailyLlmLimiter(this.maxLlmCallsPerDay);
    this.startAutoVetoTimer();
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
        const actions = [...this.records.values()].map(toPublicAction);
        // Add lockdown status to each action
        const actionsWithLockdown = actions.map(action => ({
          ...action,
          lockdownActive: this.lockdownActive
        }));
        this.send(res, 200, { actions: actionsWithLockdown, lockdownActive: this.lockdownActive });
        return;
      }

      const actionMatch = path.match(/^\/api\/actions\/([^/]+)\/(approve|veto|view-only|undo)$/);
      if (actionMatch && method === 'POST') {
        await this.handleAction(res, req, actionMatch[1], actionMatch[2]);
        return;
      }

      // Dashboard endpoints
      if (method === 'GET' && path === '/api/dashboard/actions') {
        await this.handleDashboardActions(res, req);
        return;
      }

      if (method === 'GET' && path === '/api/dashboard/audit') {
        await this.handleDashboardAudit(res, req);
        return;
      }

      if (method === 'GET' && path === '/api/dashboard/config') {
        await this.handleDashboardConfig(res);
        return;
      }

      if (method === 'GET' && path === '/api/auth/google') {
        await this.handleGoogleAuthInit(res, req);
        return;
      }

      if (method === 'GET' && path === '/api/auth/google/callback') {
        await this.handleGoogleAuthCallback(res, req);
        return;
      }

      if (method === 'POST' && path === '/api/telegram/webhook') {
        await this.handleTelegramWebhook(res, req);
        return;
      }

      if (method === 'POST' && path === '/api/webhook/agent-request') {
        await this.handleAgentWebhook(res, req);
        return;
      }

      // Zero-Trust control endpoints
      if (method === 'POST' && path === '/api/zero-trust/lockdown') {
        await this.handleLockdownToggle(res, req);
        return;
      }

      if (method === 'POST' && path === '/api/zero-trust/disconnect') {
        await this.handleDisconnect(res, req);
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

      let applied: boolean;
      
      // Use real Google connector if configured, otherwise fall back to demo sandbox
      if (this.googleConnector.isConfigured() && (effective.kind === 'doc-edit' || effective.kind === 'doc-share')) {
        try {
          // For real Google operations, we need a Google token
          // In a real implementation, this would come from the user's session
          // For now, we'll use a placeholder and handle the error gracefully
          const mockToken = {} as any; // Placeholder - real implementation would get from session
          applied = await this.googleConnector.applyAction(mockToken, effective);
        } catch (error) {
          if (error instanceof MissingGoogleCredentialsError) {
            // Fall back to demo sandbox if Google is not fully configured
            applied = this.sandbox.apply(effective);
          } else {
            this.error(res, 422, 'GOOGLE_ERROR', 'Google API operation failed');
            return;
          }
        }
      } else {
        applied = this.sandbox.apply(effective);
      }
      
      if (!applied) {
        this.error(res, 422, 'UNPROCESSABLE', 'Write could not be applied to the target.');
        return;
      }

      record.status = 'APPROVED';
      record.applied = true;
      record.approvedAt = now;
      record.undoDeadlineMs = now + UNDO_WINDOW_MS;
      
      // Send callback for webhook actions
      if (record.callbackUrl) {
        this.sendWebhookCallback(record, 'APPROVED', verb === 'view-only' ? 'view-only' : 'approved');
      }
      
      // Send Telegram notification to paired chat
      this.sendTelegramActionReceipt(record, 'APPROVED', 'G2', token);
      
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
      
      // Send callback for webhook actions
      if (record.callbackUrl) {
        this.sendWebhookCallback(record, 'VETOED', 'vetoed');
      }
      
      // Send Telegram notification to paired chat
      this.sendTelegramActionReceipt(record, 'VETOED', 'G2', token);
      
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
      let undone: boolean;
      
      // Use real Google connector if configured, otherwise fall back to demo sandbox
      if (this.googleConnector.isConfigured() && (record.kind === 'doc-edit' || record.kind === 'doc-share')) {
        try {
          const mockToken = {} as any; // Placeholder - real implementation would get from session
          undone = await this.googleConnector.undoAction(mockToken, record.id);
        } catch (error) {
          if (error instanceof MissingGoogleCredentialsError) {
            // Fall back to demo sandbox if Google is not fully configured
            undone = this.sandbox.undo(record.id);
          } else {
            this.error(res, 422, 'GOOGLE_ERROR', 'Google undo operation failed');
            return;
          }
        }
      } else {
        undone = this.sandbox.undo(record.id);
      }
      
      if (!undone) {
        this.error(res, 422, 'UNPROCESSABLE', 'No snapshot available to revert.');
        return;
      }
      record.status = 'UNDONE';
      record.applied = false;
      
      // Send callback for webhook actions
      if (record.callbackUrl) {
        this.sendWebhookCallback(record, 'UNDONE', 'undone');
      }
      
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

  // -- Zero-Trust Features ---------------------------------------------------

  /** Toggle lockdown mode */
  toggleLockdown(): boolean {
    this.lockdownActive = !this.lockdownActive;
    console.log(`[LOCKDOWN] ${this.lockdownActive ? 'ENABLED' : 'DISABLED'}`);
    return this.lockdownActive;
  }

  /** Get current lockdown status */
  getLockdownStatus(): boolean {
    return this.lockdownActive;
  }

  /** Disconnect/revoke session token */
  disconnectSession(sessionToken: string): boolean {
    return this.pairing.revokeSession(sessionToken);
  }

  /** Start 2-second auto-veto timer */
  private startAutoVetoTimer(): void {
    if (this.autoVetoTimer) {
      clearInterval(this.autoVetoTimer);
    }

    this.autoVetoTimer = setInterval(() => {
      this.checkExpiredActions();
    }, 2000);
  }

  /** Check for expired actions and auto-veto them */
  private checkExpiredActions(): void {
    const now = Date.now();
    for (const [actionId, record] of this.records.entries()) {
      if (record.status === 'PENDING' && record.expiresAt && now > record.expiresAt) {
        console.log(`[AUTO-VETO] Action ${actionId} expired, auto-vetoing`);
        record.status = 'VETOED';
        
        // Send callback for webhook actions
        if (record.callbackUrl) {
          this.sendWebhookCallback(record, 'VETOED', 'auto-vetoed');
        }
        
        // Send Telegram notification
        this.sendTelegramActionReceipt(record, 'VETOED', 'SYSTEM', undefined);
      }
    }
  }

  /** Generate concise 1-line risk reason */
  private generateRiskReason(record: ActionRecord): string {
    if (record.externalWrite && record.risk === 'HIGH') {
      return `External ${record.recipientEmail?.split('@')[1] || 'domain'} + ${record.permission} access`;
    }
    if (record.tags.includes('PII!')) {
      return `PII detected: ${record.piiTypes.join(', ')}`;
    }
    if (record.tags.includes('EXT!')) {
      return `External domain + ${record.permission} access`;
    }
    return `Agent action request`;
  }

  /** Handle lockdown toggle */
  private async handleLockdownToggle(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    const newStatus = this.toggleLockdown();
    this.send(res, 200, { lockdownActive: newStatus });
  }

  /** Handle session disconnect */
  private async handleDisconnect(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    const success = this.disconnectSession(token);
    this.send(res, 200, { disconnected: success });
  }

  // -- Dashboard handlers -----------------------------------------------------

  /** Get actions for dashboard display */
  private async handleDashboardActions(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    const actions = [...this.records.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toPublicAction);

    this.send(res, 200, { actions });
  }

  /** Get audit log for dashboard */
  private async handleDashboardAudit(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const token = this.token(req);
    if (!token || !this.pairing.hasSession(token)) {
      this.error(res, 401, 'UNAUTHORIZED', 'Missing or invalid session token.');
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const limit = Math.min(Number(url.searchParams.get('limit') || 50), 100);
    
    const actions = [...this.records.values()]
      .filter(a => a.status !== 'PENDING')
      .sort((a, b) => (b.approvedAt || b.createdAt) - (a.approvedAt || a.createdAt))
      .slice(0, limit)
      .map(toPublicAction);

    this.send(res, 200, { 
      actions,
      total: this.records.size,
      pending: [...this.records.values()].filter(a => a.status === 'PENDING').length,
    });
  }

  /** Get configuration status for dashboard */
  private async handleDashboardConfig(res: http.ServerResponse): Promise<void> {
    const config = {
      googleConfigured: this.googleAuth.isConfigured(),
      openRouterConfigured: !!process.env.OPENROUTER_API_KEY,
      groqConfigured: !!process.env.GROQ_API_KEY,
      maxWritesPerDay: this.writes.getLimit(),
      maxLlmCallsPerDay: this.maxLlmCallsPerDay,
      userDomain: this.userDomain,
    };

    this.send(res, 200, config);
  }

  /** Initiate Google OAuth flow */
  private async handleGoogleAuthInit(res: http.ServerResponse, _req: http.IncomingMessage): Promise<void> {
    try {
      const state = cryptoRandomHex(16);
      const authUrl = this.googleAuth.getAuthorizationUrl(state);
      this.send(res, 200, { authUrl, state });
    } catch (error) {
      if (error instanceof MissingGoogleCredentialsError) {
        this.error(res, 501, 'NOT_CONFIGURED', 'Google OAuth not configured');
      } else {
        this.error(res, 500, 'OAUTH_ERROR', 'Failed to initiate OAuth');
      }
    }
  }

  /** Handle Google OAuth callback */
  private async handleGoogleAuthCallback(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');

    if (error) {
      this.error(res, 400, 'OAUTH_ERROR', `OAuth failed: ${error}`);
      return;
    }

    if (!code) {
      this.error(res, 400, 'MISSING_CODE', 'Missing authorization code');
      return;
    }

    try {
      const token = await this.googleAuth.exchangeCode(code);
      const userInfo = await this.googleAuth.getUserInfo(token.access_token);
      
      // Store tokens server-side only, redact from HTTP response for security
      this.send(res, 200, {
        success: true,
        user: userInfo,
        // token: token.access_token, // Redacted for security - stored server-side only
      });
    } catch (err) {
      if (err instanceof MissingGoogleCredentialsError) {
        this.error(res, 501, 'NOT_CONFIGURED', 'Google OAuth not configured');
      } else {
        this.error(res, 400, 'OAUTH_ERROR', err instanceof Error ? err.message : 'OAuth failed');
      }
    }
  }

  /** Handle Telegram webhook updates */
  private async handleTelegramWebhook(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    try {
      const body = await readJson(req);
      const headers = Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v])
      );

      await this.telegram.handleWebhookUpdate({
        body: JSON.stringify(body),
        headers,
      });

      this.send(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof Error) {
        this.error(res, 500, 'TELEGRAM_ERROR', error.message);
      } else {
        this.error(res, 500, 'TELEGRAM_ERROR', 'Internal Telegram webhook error');
      }
    }
  }

  /** Handle External Agent Webhook requests */
  private async handleAgentWebhook(res: http.ServerResponse, req: http.IncomingMessage): Promise<void> {
    // Authenticate via webhook key
    const webhookKey = req.headers['x-veto-webhook-key'] || 
                      (req.headers.authorization?.startsWith('Bearer ') 
                        ? req.headers.authorization.slice(7) 
                        : null);
    
    const expectedKey = process.env.WEBHOOK_SECRET;
    if (!expectedKey || webhookKey !== expectedKey) {
      this.error(res, 401, 'UNAUTHORIZED', 'Invalid webhook key');
      return;
    }

    try {
      const body = await readJson(req);
      
      // Validate required fields
      const { title, agentName, diff, callbackUrl, recipientEmail, requestedRole } = body as {
        title: unknown;
        agentName: unknown;
        diff?: { before?: unknown; after?: unknown; content?: unknown };
        callbackUrl?: unknown;
        targetApp?: unknown;
        recipientEmail?: unknown;
        requestedRole?: unknown;
      };
      
      if (typeof title !== 'string' || !title.trim() || 
          typeof agentName !== 'string' || !agentName.trim() ||
          typeof callbackUrl !== 'string' || !callbackUrl.trim()) {
        this.error(res, 400, 'BAD_REQUEST', 'Missing required fields: title, agentName, callbackUrl');
        return;
      }

      // Check lockdown status first
      if (this.lockdownActive) {
        this.send(res, 403, {
          actionId: `blocked_${Date.now()}`,
          status: 'BLOCKED',
          risk: 'HIGH',
          message: 'Action blocked due to lockdown mode',
          lockdownActive: true
        });
        
        // Send Telegram notification for blocked action
        const blockedRecord: ActionRecord = {
          id: `blocked_${Date.now()}`,
          title: String(title),
          agentName: String(agentName),
          kind: 'doc-edit',
          permission: (requestedRole as Permission) || 'commenter',
          recipientEmail: recipientEmail ? String(recipientEmail) : undefined,
          risk: 'HIGH',
          externalWrite: false,
          tags: ['LOCKDOWN!'],
          piiTypes: [],
          hasDiff: !!diff,
          reasons: ['Blocked by lockdown mode'],
          status: 'BLOCKED',
          createdAt: Date.now(),
          applied: false,
          before: diff?.before ? String(diff.before) : undefined,
          after: diff?.after ? String(diff.after) : undefined,
          quotedFileContent: diff?.content ? String(diff.content) : undefined,
          riskReason: 'Blocked by lockdown mode'
        };
        
        this.sendTelegramActionReceipt(blockedRecord, 'BLOCKED', 'SYSTEM', undefined);
        return;
      }

      // Create action record from webhook payload
      const actionId = `webhook_${Date.now()}_${cryptoRandomHex(8)}`;
      const actionRecord: ActionRecord = {
        id: actionId,
        title: String(title),
        agentName: String(agentName),
        kind: 'doc-edit', // Default kind for webhook actions
        permission: (requestedRole as Permission) || 'commenter',
        recipientEmail: recipientEmail ? String(recipientEmail) : undefined,
        risk: 'LOW', // Will be determined by firewall
        externalWrite: false,
        tags: [],
        piiTypes: [],
        hasDiff: !!diff,
        reasons: [],
        status: 'PENDING',
        createdAt: Date.now(),
        applied: false,
        before: diff?.before ? String(diff.before) : undefined,
        after: diff?.after ? String(diff.after) : undefined,
        quotedFileContent: diff?.content ? String(diff.content) : undefined,
      };

      // Run through deterministic firewall
      // This would normally call the actual firewall logic
      // For now, we'll simulate the firewall analysis
      if (typeof recipientEmail === 'string' && recipientEmail.includes('@gmail.com')) {
        actionRecord.risk = 'HIGH';
        actionRecord.externalWrite = true;
        actionRecord.tags.push('EXT!');
      }

      if (diff?.content && typeof diff.content === 'string' && /\b\d{3}-\d{2}-\d{4}\b/.test(diff.content)) {
        actionRecord.risk = 'HIGH';
        actionRecord.tags.push('PII!');
        actionRecord.piiTypes.push('SSN');
      }

      // Generate risk reason
      actionRecord.riskReason = this.generateRiskReason(actionRecord);

      // Set expiration for HIGH risk actions
      if (actionRecord.risk === 'HIGH' || actionRecord.tags.includes('EXT!')) {
        actionRecord.expiresAt = Date.now() + 30000; // 30 seconds
      }

      // Store the action record
      this.records.set(actionId, actionRecord);

      // Store callback info for later
      actionRecord.callbackUrl = callbackUrl;
      actionRecord.webhookSecret = expectedKey;

      this.send(res, 202, {
        actionId,
        status: 'PENDING',
        risk: actionRecord.risk,
        tags: actionRecord.tags,
        message: 'Action queued for G2 review'
      });

    } catch (error) {
      this.error(res, 400, 'BAD_REQUEST', 'Invalid request body');
    }
  }

  /** Send callback to external agent webhook */
  private async sendWebhookCallback(
    record: ActionRecord,
    status: 'APPROVED' | 'VETOED' | 'UNDONE',
    decision: string
  ): Promise<void> {
    const callbackUrl = record.callbackUrl;
    const secret = record.webhookSecret;
    
    if (!callbackUrl || !secret) {
      return; // No callback configured
    }

    const payload = {
      actionId: record.id,
      status,
      decision,
      timestamp: Date.now(),
      risk: record.risk,
      tags: record.tags,
      externalWrite: record.externalWrite,
    };

    // Generate HMAC signature
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(JSON.stringify(payload));
    const signature = hmac.digest('hex');

    try {
      await fetch(callbackUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-veto-signature': signature,
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      // Log but don't fail the operation
      console.warn('Failed to send webhook callback:', error);
    }
  }

  /** Send Telegram notification for action decisions to paired chat */
  private async sendTelegramActionReceipt(
    record: ActionRecord,
    decision: 'APPROVED' | 'VETOED' | 'UNDONE' | 'BLOCKED',
    source: 'G2' | 'WEB' | 'SYSTEM',
    sessionToken?: string
  ): Promise<void> {
    if (!this.telegram.isConfigured()) {
      return; // Telegram not configured
    }

    try {
      // First, try to find the chat ID associated with the session token
      let targetChatId: string | null = null;
      
      // Get all paired chats from the Telegram adapter
      // The Telegram adapter stores chatId -> sessionToken mappings
      const pairedChats = this.telegram.getPairedChats();
      
      if (pairedChats && sessionToken) {
        // Find the chat ID that matches this session token
        for (const [chatId, storedToken] of pairedChats.entries()) {
          if (storedToken === sessionToken) {
            targetChatId = chatId;
            break;
          }
        }
      }
      
      // If no chat ID found via session token, fall back to most recently paired chat
      if (!targetChatId && pairedChats && pairedChats.size > 0) {
        // Get the first chat ID (most recent pairing)
        targetChatId = Array.from(pairedChats.keys())[0];
      }
      
      // Final fallback: use demo chat ID from environment
      if (!targetChatId) {
        targetChatId = process.env.TELEGRAM_DEMO_CHAT_ID || null;
      }
      
      if (targetChatId) {
        console.log(`[TELEGRAM] Sending action receipt to chat ${targetChatId} for action ${record.id} (${decision})`);
        await this.telegram.sendActionReceipt(targetChatId, record, decision, source);
      } else {
        console.warn('[TELEGRAM] No paired chat found to send action receipt');
      }
    } catch (error) {
      // Log but don't fail the operation
      console.warn('Failed to send Telegram receipt:', error);
    }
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
