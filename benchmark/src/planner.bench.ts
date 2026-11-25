
// Mock planner implementation for benchmarking
export class RuleModePlanner {
  static validateJSONSchema(json: string): boolean {
    try {
      const parsed = JSON.parse(json);
      return Array.isArray(parsed) && 
             parsed.every((item: any) => 
               typeof item === 'object' &&
               typeof item.actionId === 'string' &&
               typeof item.actionType === 'string' &&
               typeof item.target === 'string' &&
               typeof item.content === 'string'
             );
    } catch {
      return false;
    }
  }
  
  static generateRuleModePlan(content: string): string {
    // Simple rule-based planning
    const actions = [];
    
    if (content.includes('comment')) {
      actions.push({
        actionId: `comment-${Date.now()}`,
        actionType: 'comment',
        target: 'document',
        content: content.slice(0, 100)
      });
    }
    
    if (content.includes('review')) {
      actions.push({
        actionId: `review-${Date.now()}`,
        actionType: 'review',
        target: 'document',
        content: 'Please review this document'
      });
    }
    
    return JSON.stringify(actions);
  }
}

if (process.argv.includes('bench')) {
  const { bench, describe } = await import('vitest');
  describe('Planner & Rule-Mode Benchmarks', () => {
  const validJSON = JSON.stringify([
    {
      actionId: 'test-1',
      actionType: 'comment',
      target: 'document',
      content: 'Test content'
    }
  ]);
  
  const invalidJSON = 'not valid json';
  
  const complexJSON = JSON.stringify([
    {
      actionId: 'test-1',
      actionType: 'comment',
      target: 'document',
      content: 'Test content'
    },
    {
      actionId: 'test-2',
      actionType: 'review',
      target: 'document',
      content: 'Please review'
    }
  ]);
  
  const sampleContent = 'This document needs review and comments for improvement';

  bench('JSON schema validation - valid simple', () => {
    RuleModePlanner.validateJSONSchema(validJSON);
  });

  bench('JSON schema validation - invalid', () => {
    RuleModePlanner.validateJSONSchema(invalidJSON);
  });

  bench('JSON schema validation - valid complex', () => {
    RuleModePlanner.validateJSONSchema(complexJSON);
  });

  bench('Rule-mode plan generation', () => {
    RuleModePlanner.generateRuleModePlan(sampleContent);
  });
});
}
