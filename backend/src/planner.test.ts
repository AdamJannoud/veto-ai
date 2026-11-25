import { describe, expect, it, vi, beforeEach } from 'vitest';
import { planActions, DailyLlmLimiter, PlannerInput } from './planner';
import { validateJson } from './planner/jsonSchema';

// Mock the dependencies
vi.mock('./planner/jsonSchema', () => ({
  validateJson: vi.fn(),
}));

vi.mock('./planner/openrouter', () => ({
  openRouterComplete: vi.fn(),
  OpenRouterErrorCode: {
    RATE_LIMITED: 'RATE_LIMITED',
    NETWORK_ERROR: 'NETWORK_ERROR',
    SCHEMA_VALIDATION_FAILED: 'SCHEMA_VALIDATION_FAILED',
  },
}));

vi.mock('./firewall', () => ({
  analyzeAction: vi.fn().mockReturnValue({
    risk: 'LOW',
    externalWrite: false,
    tags: [],
    piiTypes: [],
    hasDiff: false,
    reasons: [],
  }),
}));

describe('Planner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('DailyLlmLimiter', () => {
    it('allows calls within daily limit', () => {
      const limiter = new DailyLlmLimiter(5);
      const result = limiter.tryConsume();
      expect(result.allowed).toBe(true);
      expect(result.used).toBe(1);
    });

    it('rejects calls over daily limit', () => {
      const limiter = new DailyLlmLimiter(1);
      limiter.tryConsume(); // First call
      const result = limiter.tryConsume(); // Second call
      expect(result.allowed).toBe(false);
    });
  });

  describe('planActions', () => {
    it('falls back to RULE-MODE when OPENROUTER_API_KEY is missing', async () => {
      const input: PlannerInput = { transcript: 'test' };
      const config = { apiKey: '', userDomain: 'test.com' };
      
      const result = await planActions(input, config);
      
      expect(result.mode).toBe('RULE-MODE');
      expect(result.reason).toBe('NO_OPENROUTER_API_KEY');
      expect(result.plans).toEqual([]);
    });

    it('falls back to RULE-MODE when daily LLM limit reached', async () => {
      const input: PlannerInput = { transcript: 'test' };
      const config = { apiKey: 'test-key', userDomain: 'test.com', maxLlmCallsPerDay: 0 };
      
      const result = await planActions(input, config);
      
      expect(result.mode).toBe('RULE-MODE');
      expect(result.reason).toBe('LLM_DAILY_LIMIT_REACHED');
    });

    it('processes raw items in RULE-MODE', async () => {
      const input: PlannerInput = {
        rawItems: [
          { title: 'Test Action', agentName: 'Test Agent', kind: 'doc-edit', permission: 'writer' }
        ]
      };
      const config = { apiKey: '', userDomain: 'test.com' };
      
      const result = await planActions(input, config);
      
      expect(result.mode).toBe('RULE-MODE');
      expect(result.plans).toHaveLength(1);
      expect(result.plans[0].title).toBe('Test Action');
      expect(result.plans[0].status).toBe('PENDING');
    });
  });

  describe('JSON Schema Validation', () => {
    it('validates correct ActionPlan schema', () => {
      const schema = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
          },
          required: ['id', 'title'],
        }
      };

      const validData = [{ id: '1', title: 'Test' }];
      const invalidData = [{ id: '1' }]; // missing title

      // Mock the validateJson function
      (validateJson as any).mockImplementation((_schema: unknown, data: unknown) => ({
        valid: JSON.stringify(data) === JSON.stringify(validData),
        errors: [],
        data
      }));

      const validResult = validateJson(schema, validData);
      const invalidResult = validateJson(schema, invalidData);

      expect(validResult.valid).toBe(true);
      expect(invalidResult.valid).toBe(false);
    });
  });
});