/**
 * Deterministic Policy Firewall (pure TypeScript, zero LLM dependency).
 *
 * Orchestrates the three guards:
 *   1. [EXT!]  external write detection
 *   2. [PII!]  regex PII detection
 *   3. Diff Guard  (Before -> After / quoted preview required)
 *
 * Produces a single verdict consumed by the lens (risk level, tags, and the
 * `externalWrite` flag that flips the default focused action to VETO).
 */

import type { ActionPlan, FirewallVerdict, RiskLevel } from '../types';
import { analyzeExternalRecipient } from './ext';
import { detectPii, isSeverePii } from './pii';
import { hasDiffPreview } from './diffGuard';

const RISK_ORDER: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

export function analyzeAction(action: ActionPlan, userDomain: string): FirewallVerdict {
  const reasons: string[] = [];
  const tags: string[] = [];
  let risk: RiskLevel = 'LOW';
  let externalWrite = false;

  // 1. [EXT!]
  const ext = analyzeExternalRecipient(action.recipientEmail, action.permission, userDomain);
  if (ext.tag) {
    tags.push(ext.tag);
    risk = maxRisk(risk, 'HIGH');
    externalWrite = ext.externalWrite;
    reasons.push(`external ${action.permission} share to ${action.recipientEmail}`);
  } else if (ext.external) {
    reasons.push(`external recipient (read-only): ${action.recipientEmail}`);
  }

  // 2. [PII!]
  const writeText = [action.after, action.before, action.quotedFileContent].filter(Boolean).join(' ');
  const piiTypes = detectPii(writeText);
  if (piiTypes.length > 0) {
    tags.push('PII!');
    const severe = piiTypes.some(isSeverePii);
    risk = maxRisk(risk, severe ? 'HIGH' : 'MEDIUM');
    reasons.push(`PII detected: ${piiTypes.join(', ')}`);
  }

  // 3. Diff Guard
  const diff = hasDiffPreview(action);
  if (!diff) {
    risk = maxRisk(risk, 'MEDIUM');
    reasons.push('missing Before->After or quotedFileContent preview');
  }

  return {
    risk,
    externalWrite,
    tags: [...new Set(tags)],
    piiTypes,
    hasDiff: diff,
    reasons,
  };
}
