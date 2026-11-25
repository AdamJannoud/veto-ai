/**
 * OpenRouter client — strict JSON schema response with retries & error classification.
 * Zero write authority: returns parsed JSON plans only; never executes side effects.
 */



/** Fetch-compatible signature (global fetch satisfies this). */
export type FetchLike = typeof globalThis.fetch;

/** Error codes surfaced to the planner so it can trigger RULE-MODE fallback. */
export enum OpenRouterErrorCode {
  MISSING_API_KEY = 'MISSING_API_KEY',
  RATE_LIMITED = 'RATE_LIMITED',
  NETWORK_ERROR = 'NETWORK_ERROR',
  SCHEMA_VALIDATION_FAILED = 'SCHEMA_VALIDATION_FAILED',
  BAD_RESPONSE = 'BAD_RESPONSE',
  INTERNAL = 'INTERNAL',
}

/** Custom error with classified code. */
export class OpenRouterError extends Error {
  readonly code: OpenRouterErrorCode;
  readonly status?: number;
  readonly responseBody?: string;

  constructor(code: OpenRouterErrorCode, message: string, status?: number, responseBody?: string) {
    super(message);
    this.name = 'OpenRouterError';
    this.code = code;
    this.status = status;
    this.responseBody = responseBody;
  }
}

export interface OpenRouterConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  /** Optional: custom system prompt for the planner. */
  systemPrompt?: string;
}

/** Request payload to OpenRouter. */
interface OpenRouterRequest {
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  response_format: {
    type: 'json_schema';
    json_schema: {
      name: string;
      strict: boolean;
      schema: Record<string, unknown>;
    };
  };
  temperature: number;
  max_tokens?: number;
}

/** Raw OpenRouter response. */
interface OpenRouterResponse {
  choices: Array<{
    message: { content: string; role: string };
    finish_reason: string;
  }>;
  error?: { message: string; type: string; code: string | number };
}

/**
 * Send a strict JSON-schema-constrained completion to OpenRouter.
 * @throws OpenRouterError — always typed so caller can switch on .code
 */
export async function openRouterComplete(
  request: OpenRouterRequest,
  config: OpenRouterConfig,
  deps: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<Record<string, unknown> | unknown[]> {
  const { fetchImpl = globalThis.fetch, timeoutMs = 30_000 } = deps;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
        'HTTP-Referer': 'https://veto-ai.local',
        'X-Title': 'Veto AI Planner',
      },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new OpenRouterError(OpenRouterErrorCode.NETWORK_ERROR, 'Request timed out');
    }
    throw new OpenRouterError(
      OpenRouterErrorCode.NETWORK_ERROR,
      err instanceof Error ? err.message : 'Network error',
    );
  } finally {
    clearTimeout(timeoutId);
  }

  const responseText = await response.text();

  if (!response.ok) {
    // Rate limit (429) => RULE-MODE fallback
    if (response.status === 429) {
      throw new OpenRouterError(OpenRouterErrorCode.RATE_LIMITED, 'Rate limited (429)', 429, responseText);
    }
    // 401 => invalid key (treat as missing)
    if (response.status === 401) {
      throw new OpenRouterError(OpenRouterErrorCode.MISSING_API_KEY, 'Invalid API key', 401, responseText);
    }
    // Other HTTP errors => bad response
    throw new OpenRouterError(OpenRouterErrorCode.BAD_RESPONSE, `HTTP ${response.status}`, response.status, responseText);
  }

  let parsed: OpenRouterResponse;
  try {
    parsed = JSON.parse(responseText) as OpenRouterResponse;
  } catch {
    throw new OpenRouterError(OpenRouterErrorCode.BAD_RESPONSE, 'Invalid JSON response', response.status, responseText);
  }

  if (!parsed.choices?.length || !parsed.choices[0].message?.content) {
    throw new OpenRouterError(OpenRouterErrorCode.BAD_RESPONSE, 'Empty choices in response', response.status, responseText);
  }

  const content = parsed.choices[0].message.content.trim();
  if (!content) {
    throw new OpenRouterError(OpenRouterErrorCode.BAD_RESPONSE, 'Empty content', response.status, responseText);
  }

  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new OpenRouterError(
      OpenRouterErrorCode.SCHEMA_VALIDATION_FAILED,
      'Model did not return valid JSON',
      response.status,
      content,
    );
  }

  return json as Record<string, unknown> | unknown[];
}

/** Build the standard planner request with the given JSON schema. */
export function buildPlannerRequest(
  userPrompt: string,
  schema: Record<string, unknown>,
  systemPrompt?: string,
): OpenRouterRequest {
  return {
    model: '', // filled by caller
    messages: [
      ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
      { role: 'user' as const, content: userPrompt },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'ActionPlanArray',
        strict: true,
        schema,
      },
    },
    temperature: 0,
  };
}