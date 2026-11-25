/**
 * [PII!] — deterministic regex detection (zero AI).
 *
 * Detects emails, phone numbers, credit card numbers, API keys/tokens and
 * sensitive financial figures in the text that would be written. Returns the
 * list of matched PII categories.
 */

export type PiiType = 'EMAIL' | 'PHONE' | 'CREDIT_CARD' | 'API_KEY' | 'SSN' | 'FINANCIAL';

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RES = [
  /(?:\+\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/, // (555) 123-4567, +1 555 123 4567
  /\+\d{1,3}\s\d{2}\s\d{3}\s\d{4}\b/, // +966 55 123 4567
];
const CREDIT_CARD_RE = /\b(?:\d[ -]?){13,16}\b/;
const API_KEY_RE = /\b(?:sk|pk|gsk)[_-][A-Za-z0-9_-]{8,}\b|\b(?:api[_-]?key|token|secret)\s*[=:]\s*[A-Za-z0-9_-]{8,}\b/i;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/;
const FINANCIAL_RE = /\$\s?\d[\d,]*(?:\.\d{1,2})?\b/;

const PATTERNS: ReadonlyArray<readonly [PiiType, RegExp | RegExp[]]> = [
  ['EMAIL', EMAIL_RE],
  ['PHONE', PHONE_RES],
  ['CREDIT_CARD', CREDIT_CARD_RE],
  ['API_KEY', API_KEY_RE],
  ['SSN', SSN_RE],
  ['FINANCIAL', FINANCIAL_RE],
];

/** PII categories that are considered secrets/financial (HIGH severity). */
const SEVERE_PII: ReadonlySet<PiiType> = new Set(['CREDIT_CARD', 'SSN', 'API_KEY', 'FINANCIAL']);

export function detectPii(text: string): PiiType[] {
  if (!text) return [];
  const found = new Set<PiiType>();
  for (const [type, re] of PATTERNS) {
    const matches = Array.isArray(re) ? re.some((r) => r.test(text)) : re.test(text);
    if (matches) found.add(type);
  }
  return [...found];
}

export function isSeverePii(type: PiiType): boolean {
  return SEVERE_PII.has(type);
}
