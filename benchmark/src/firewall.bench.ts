import type { ActionPlan } from './types';

// Mock firewall implementation for benchmarking
export class DeterministicFirewall {
  private static EXTERNAL_DOMAINS = new Set(['gmail.com', 'yahoo.com', 'outlook.com']);
  private static PII_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b\d{3}-\d{2}-\d{4}\b|\b\d{16}\b/g;
  
  static analyzeRisk(action: ActionPlan): 'LOW' | 'MEDIUM' | 'HIGH' {
    // External domain check
    if (action.target.includes('@')) {
      const domain = action.target.split('@')[1];
      if (this.EXTERNAL_DOMAINS.has(domain)) {
        return 'HIGH';
      }
    }
    
    // PII detection
    if (this.PII_REGEX.test(action.content)) {
      return 'HIGH';
    }
    
    // Destructive action check
    const destructiveKeywords = ['delete', 'remove', 'destroy', 'erase', 'wipe'];
    if (destructiveKeywords.some(keyword => action.content.toLowerCase().includes(keyword))) {
      return 'MEDIUM';
    }
    
    return 'LOW';
  }
  
  static isDailyLimitExceeded(actionId: string, dailyWrites: Map<string, number>): boolean {
    const count = dailyWrites.get(actionId) || 0;
    return count >= 100; // Daily write limit
  }
}

if (process.argv.includes('bench')) {
  const { bench, describe } = await import('vitest');
  describe('Firewall & Zero Write Authority Benchmarks', () => {
  const safeAction: ActionPlan = {
    actionId: 'safe-1',
    actionType: 'comment',
    target: 'internal@company.com',
    content: 'This looks good, please review.',
    riskLevel: 'LOW'
  };
  
  const externalAction: ActionPlan = {
    actionId: 'external-1',
    actionType: 'permission',
    target: 'user@gmail.com',
    content: 'Grant editor access',
    riskLevel: 'LOW'
  };
  
  const piiAction: ActionPlan = {
    actionId: 'pii-1',
    actionType: 'document',
    target: 'report.docx',
    content: 'User email: john.doe@example.com, SSN: 123-45-6789',
    riskLevel: 'LOW'
  };
  
  const dailyWrites = new Map<string, number>([['test-action', 99]]);

  bench('Safe write risk analysis', () => {
    DeterministicFirewall.analyzeRisk(safeAction);
  });

  bench('External write risk analysis', () => {
    DeterministicFirewall.analyzeRisk(externalAction);
  });

  bench('PII detection risk analysis', () => {
    DeterministicFirewall.analyzeRisk(piiAction);
  });

  bench('Daily write limit check (under limit)', () => {
    DeterministicFirewall.isDailyLimitExceeded('new-action', dailyWrites);
  });

  bench('Daily write limit check (at limit)', () => {
    DeterministicFirewall.isDailyLimitExceeded('test-action', dailyWrites);
  });
});
}
