import { describe, expect, it } from 'vitest';

import { analyzeAction } from './firewall';
import { detectPii } from './firewall/pii';
import { analyzeExternalRecipient, emailDomain, isWritePermission } from './firewall/ext';
import { hasDiffPreview } from './firewall/diffGuard';
import type { ActionPlan } from './types';

const USER_DOMAIN = 'veto-ai.com';

function plan(overrides: Partial<ActionPlan> = {}): ActionPlan {
  return {
    id: 'a1',
    title: 'Test',
    agentName: 'Agent',
    kind: 'doc-edit',
    permission: 'writer',
    before: 'x',
    after: 'y',
    ...overrides,
  };
}

describe('emailDomain / external recipient', () => {
  it('extracts the domain from an email', () => {
    expect(emailDomain('rami@client.com')).toBe('client.com');
    expect(emailDomain('Adam@VETO-AI.com')).toBe('veto-ai.com');
  });

  it('detects external writer/editor as an external write', () => {
    const r = analyzeExternalRecipient('rami@client.com', 'editor', USER_DOMAIN);
    expect(r.external).toBe(true);
    expect(r.externalWrite).toBe(true);
    expect(r.tag).toBe('EXT!');
  });

  it('treats same-domain writes as internal', () => {
    const r = analyzeExternalRecipient('adam@veto-ai.com', 'editor', USER_DOMAIN);
    expect(r.externalWrite).toBe(false);
    expect(r.tag).toBeNull();
  });

  it('treats external read-only recipients as non-write', () => {
    const r = analyzeExternalRecipient('rami@client.com', 'reader', USER_DOMAIN);
    expect(r.external).toBe(true);
    expect(r.externalWrite).toBe(false);
    expect(r.tag).toBeNull();
  });

  it('classifies write permissions', () => {
    expect(isWritePermission('writer')).toBe(true);
    expect(isWritePermission('editor')).toBe(true);
    expect(isWritePermission('reader')).toBe(false);
    expect(isWritePermission('commenter')).toBe(false);
  });
});

describe('PII detection', () => {
  it('detects an email', () => {
    expect(detectPii('contact john@doe.com now')).toContain('EMAIL');
  });

  it('detects a phone number', () => {
    expect(detectPii('Call +966 55 123 4567')).toContain('PHONE');
    expect(detectPii('Call (555) 123-4567')).toContain('PHONE');
  });

  it('detects a credit card', () => {
    expect(detectPii('Card 4111 1111 1111 1111')).toContain('CREDIT_CARD');
  });

  it('detects an API key', () => {
    expect(detectPii('sk-or-v1-abcdefghijklmnop')).toContain('API_KEY');
    expect(detectPii('api_key: abcdef1234567890')).toContain('API_KEY');
  });

  it('detects an SSN', () => {
    expect(detectPii('SSN 123-45-6789')).toContain('SSN');
  });

  it('detects a financial figure', () => {
    expect(detectPii('Transfer $1,250.00')).toContain('FINANCIAL');
  });

  it('returns empty for clean text', () => {
    expect(detectPii('Revenue grew 18% YoY')).toEqual([]);
  });
});

describe('Diff Guard', () => {
  it('requires before+after or quotedFileContent', () => {
    expect(hasDiffPreview({ before: 'a', after: 'b' })).toBe(true);
    expect(hasDiffPreview({ quotedFileContent: 'some quoted text' })).toBe(true);
    expect(hasDiffPreview({ before: 'a' })).toBe(false);
    expect(hasDiffPreview({})).toBe(false);
  });
});

describe('analyzeAction (orchestration)', () => {
  it('flags an external editor share as HIGH + [EXT!] + externalWrite', () => {
    const v = analyzeAction(
      plan({
        kind: 'doc-share',
        permission: 'editor',
        recipientEmail: 'rami@client.com',
        before: 'No access',
        after: 'Editor access',
      }),
      USER_DOMAIN,
    );
    expect(v.risk).toBe('HIGH');
    expect(v.externalWrite).toBe(true);
    expect(v.tags).toContain('EXT!');
  });

  it('flags PII as [PII!] with at least MEDIUM risk', () => {
    const v = analyzeAction(plan({ after: 'Phone: +966 55 123 4567' }), USER_DOMAIN);
    expect(v.tags).toContain('PII!');
    expect(v.risk).toBe('MEDIUM');
    expect(v.externalWrite).toBe(false);
  });

  it('escalates secret PII (card) to HIGH', () => {
    const v = analyzeAction(plan({ after: 'Card 4111 1111 1111 1111' }), USER_DOMAIN);
    expect(v.tags).toContain('PII!');
    expect(v.risk).toBe('HIGH');
  });

  it('flags a missing diff preview', () => {
    const v = analyzeAction(plan({ before: undefined, after: undefined }), USER_DOMAIN);
    expect(v.hasDiff).toBe(false);
    expect(v.risk).toBe('MEDIUM');
  });

  it('keeps a safe internal edit at LOW risk', () => {
    const v = analyzeAction(plan({ after: 'Revenue grew 18% YoY' }), USER_DOMAIN);
    expect(v.risk).toBe('LOW');
    expect(v.tags).toEqual([]);
    expect(v.externalWrite).toBe(false);
  });
});
