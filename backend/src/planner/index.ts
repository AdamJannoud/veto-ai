/**
 * OpenRouter LLM Planner Layer — Strict JSON Schema validation & Zero Write Authority.
 *
 * Every proposed action is returned as a validated `ActionPlan[]` ONLY; the caller (g2-app)
 * enqueues them as PENDING records and never applies writes directly.
 *
 * Fallback to `[RULE-MODE]` when:
 *   - OPENROUTER_API_KEY missing,
 *   - OpenRouter returns HTTP 429 (rate limit),
 *   - Network error / timeout,
 *   - Model response fails JSON schema validation, or
 *   - The model itself throws an exception.
 */

import type { ActionPlan, ActionRecord, Permission } from '../types';
import { validateJson } from './jsonSchema';
import { OpenRouterConfig, buildPlannerRequest, openRouterComplete, OpenRouterErrorCode } from './openrouter';
import { analyzeAction } from '../firewall';


/** Daily LLM call budget limiter. */
export class DailyLlmLimiter {
  private counters = new Map<string, { count: number; dayStart: number }>();
  constructor(private readonly maxCallsPerDay: number = 200) {}

  tryConsume(now: number = Date.now()): { allowed: boolean; used: number; limit: number } {
    const dayStart = now - (now % (24 * 60 * 60 * 1000));
    const key = new Date(dayStart).toISOString().slice(0, 10); // YYYY-MM-DD
    const entry = this.counters.get(key);
    
    // Immediately reject if daily limit is 0
    if (this.maxCallsPerDay === 0) {
      return { allowed: false, used: 0, limit: 0 };
    }
    
    if (!entry || now - entry.dayStart >= 24 * 60 * 60 * 1000) {
      this.counters.set(key, { count: 1, dayStart });
      return { allowed: true, used: 1, limit: this.maxCallsPerDay };
    }
    if (entry.count >= this.maxCallsPerDay) {
      return { allowed: false, used: entry.count, limit: this.maxCallsPerDay };
    }
    entry.count += 1;
    return { allowed: true, used: entry.count, limit: this.maxCallsPerDay };
  }

  usedToday(now: number = Date.now()): number {
    const dayStart = now - (now % (24 * 60 * 60 * 1000));
    const key = new Date(dayStart).toISOString().slice(0, 10);
    const entry = this.counters.get(key);
    if (!entry || now - entry.dayStart >= 24 * 60 * 60 * 1000) return 0;
    return entry.count;
  }

  resetAll(): void {
    this.counters.clear();
  }
}

export interface PlannerInput {
  transcript?: string;
  rawItems?: Array<Record<string, unknown>>;
}

export interface PlannerResult {
  mode: 'LIVE' | 'RULE-MODE';
  plans: ActionRecord[];
  reason?: string;
}

export function getActionPlanSchema(): Record<string, unknown> {
  return {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'title', 'agentName', 'kind', 'permission'],
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 128 },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        agentName: { type: 'string', minLength: 1, maxLength: 120 },
        kind: { type: 'string', enum: ['doc-edit', 'doc-share', 'slack-post'] },
        permission: { type: 'string', enum: ['reader', 'commenter', 'writer', 'editor', 'owner'] },
        recipientEmail: { type: 'string', maxLength: 254 },
        docId: { type: 'string', maxLength: 128 },
        channelId: { type: 'string', maxLength: 128 },
        before: { type: 'string', maxLength: 4000 },
        after: { type: 'string', maxLength: 4000 },
        quotedFileContent: { type: 'string', maxLength: 4000 },
      },
    },
  };
}

export const DEFAULT_SYSTEM_PROMPT = `You are the Veto AI Planner for Even Realities G2 Smart Glasses. Convert the user natural-language intent into a JSON array of ActionPlan objects. Each ActionPlan MUST match the provided JSON Schema exactly. Only output valid JSON — no explanations, no markdown, no extra keys.`;
/**
 * Core planner orchestration.
 * Returns a `PlannerResult` with validated `ActionPlan[]` ONLY.
 * The caller (g2-app) enqueues them as PENDING records; this function NEVER applies writes.
 */
export async function planActions(
  input: PlannerInput,
  config: Partial<OpenRouterConfig> & { userDomain: string; maxLlmCallsPerDay?: number },
  deps: { fetchImpl?: typeof fetch; limiter?: DailyLlmLimiter } = {},
): Promise<PlannerResult> {
  const apiKey = config.apiKey ?? '';
  const model = config.model ?? 'openai/gpt-4o-mini';
  const baseUrl = config.baseUrl ?? 'https://openrouter.ai/api/v1';
  const systemPrompt = config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const userDomain = config.userDomain ?? 'veto-ai.com';
  const maxLlmCallsPerDay = config.maxLlmCallsPerDay ?? 200;

  const limiter = deps.limiter ?? new DailyLlmLimiter(maxLlmCallsPerDay);
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  let mode: 'LIVE' | 'RULE-MODE';
  let reason: string | undefined;
  let plans: ActionRecord[] = [];

  if (!apiKey) {
    mode = 'RULE-MODE';
    reason = 'NO_OPENROUTER_API_KEY';
  } else {
    const limitResult = limiter.tryConsume();
    if (!limitResult.allowed) {
      mode = 'RULE-MODE';
      reason = 'LLM_DAILY_LIMIT_REACHED';
    } else {
      try {
        const schema = getActionPlanSchema();
        const requestBody = buildPlannerRequest(input.transcript ?? '', schema, systemPrompt);
        requestBody.model = model;

        const response = await openRouterComplete(requestBody, { apiKey, model, baseUrl }, { fetchImpl });
        const content = typeof response === 'string' ? response : JSON.stringify(response);
        const parsed = JSON.parse(content) as ActionPlan[];

        const validation = validateJson(schema, parsed);
        if (!validation.valid) {
          throw new Error(`LLM response failed schema validation: ${JSON.stringify(validation.errors)}`);
        }

        plans = parsed.map((p) => {
          const verdict = analyzeAction(p, userDomain);
          return {
            ...p,
            id: p.id ?? cryptoRandomHex(16),
            status: 'PENDING',
            createdAt: Date.now(),
            applied: false,
            risk: verdict.risk,
            externalWrite: verdict.externalWrite,
            tags: verdict.tags,
            piiTypes: [],
            hasDiff: verdict.hasDiff,
            reasons: verdict.reasons,
          } as ActionRecord;
        });

        mode = 'LIVE';
      } catch (err: any) {
        if (err?.code === OpenRouterErrorCode.RATE_LIMITED) {
          mode = 'RULE-MODE';
          reason = 'RATE_LIMITED';
        } else if (err?.code === OpenRouterErrorCode.NETWORK_ERROR) {
          mode = 'RULE-MODE';
          reason = 'NETWORK_ERROR';
        } else if (err?.code === OpenRouterErrorCode.SCHEMA_VALIDATION_FAILED) {
          mode = 'RULE-MODE';
          reason = 'SCHEMA_INVALID';
        } else if (err?.code === OpenRouterErrorCode.MISSING_API_KEY) {
          mode = 'RULE-MODE';
          reason = 'MISSING_API_KEY';
        } else {
          mode = 'RULE-MODE';
          reason = err?.message ?? 'UNEXPECTED_ERROR';
        }
      }
    }
  }

  if (mode === 'RULE-MODE') {
    if (input.rawItems && input.rawItems.length > 0) {
      plans = input.rawItems.map((raw) => {
        const plan: ActionRecord = {
          id: cryptoRandomHex(16),
          title: String(raw.title ?? 'Raw Action'),
          agentName: String(raw.agentName ?? 'Unknown Agent'),
          kind: (raw.kind as ActionPlan['kind']) ?? 'doc-edit',
          permission: (raw.permission as Permission) ?? 'writer',
          recipientEmail: raw.recipientEmail ? String(raw.recipientEmail) : undefined,
          docId: raw.docId ? String(raw.docId) : undefined,
          channelId: raw.channelId ? String(raw.channelId) : undefined,
          before: raw.before ? String(raw.before) : undefined,
          after: raw.after ? String(raw.after) : undefined,
          quotedFileContent: raw.quotedFileContent ? String(raw.quotedFileContent) : undefined,
          status: 'PENDING',
          createdAt: Date.now(),
          applied: false,
          risk: 'LOW',
          externalWrite: false,
          tags: [],
          piiTypes: [],
          hasDiff: false,
          reasons: [],
        };
        return plan;
      });

      plans = plans.map((plan) => {
        const verdict = analyzeAction(plan, userDomain);
        return {
          ...plan,
          ...verdict,
          status: 'PENDING' as const,
          createdAt: Date.now(),
          applied: false,
        } as ActionRecord;
      });
    } else {
      plans = [];
    }
  }

  return { mode, plans, reason };
}

function cryptoRandomHex(bytes: number): string {
  return require('node:crypto').randomBytes(bytes).toString('hex');
}