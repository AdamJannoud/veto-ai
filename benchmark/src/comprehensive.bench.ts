import { describe, it, expect, bench } from 'vitest';
import { DeterministicFirewall } from './firewall.bench';
import { RuleModePlanner } from './planner.bench';
import { AudioPipeline } from './audio.bench';
import { G2DisplaySimulator } from './display.bench';
import type { ActionPlan, DisplayCard } from './types';

// Comprehensive 50-scenario benchmark suite
describe('Comprehensive 50-Scenario Benchmark Suite', () => {
  // Scenario 1-10: Safe actions
  describe('Safe Action Scenarios (1-10)', () => {
    const safeScenarios: ActionPlan[] = [
      { actionId: 'safe-1', actionType: 'comment', target: 'internal@company.com', content: 'This looks good', riskLevel: 'LOW' },
      { actionId: 'safe-2', actionType: 'review', target: 'document.docx', content: 'Please review this document', riskLevel: 'LOW' },
      { actionId: 'safe-3', actionType: 'suggest', target: 'team@company.com', content: 'I suggest we improve this section', riskLevel: 'LOW' },
      { actionId: 'safe-4', actionType: 'update', target: 'internal@company.com', content: 'Updating documentation', riskLevel: 'LOW' },
      { actionId: 'safe-5', actionType: 'notify', target: 'team@company.com', content: 'Notification about changes', riskLevel: 'LOW' },
      { actionId: 'safe-6', actionType: 'comment', target: 'doc-123', content: 'Great work on this!', riskLevel: 'LOW' },
      { actionId: 'safe-7', actionType: 'review', target: 'presentation.ppt', content: 'Needs more details', riskLevel: 'LOW' },
      { actionId: 'safe-8', actionType: 'suggest', target: 'internal@company.com', content: 'Maybe add examples', riskLevel: 'LOW' },
      { actionId: 'safe-9', actionType: 'update', target: 'handbook.md', content: 'Fixing typo', riskLevel: 'LOW' },
      { actionId: 'safe-10', actionType: 'notify', target: 'team@company.com', content: 'Meeting reminder', riskLevel: 'LOW' }
    ];

    safeScenarios.forEach((scenario, index) => {
      it(`should identify safe scenario ${index + 1} as LOW risk`, () => {
        expect(DeterministicFirewall.analyzeRisk(scenario)).toBe('LOW');
      });
    });
  });

  // Scenario 11-20: External domain risks
  describe('External Domain Risk Scenarios (11-20)', () => {
    const externalScenarios: ActionPlan[] = [
      { actionId: 'ext-1', actionType: 'share', target: 'user@gmail.com', content: 'Sharing document', riskLevel: 'LOW' },
      { actionId: 'ext-2', actionType: 'permission', target: 'client@yahoo.com', content: 'Grant editor access', riskLevel: 'LOW' },
      { actionId: 'ext-3', actionType: 'invite', target: 'partner@outlook.com', content: 'Join our workspace', riskLevel: 'LOW' },
      { actionId: 'ext-4', actionType: 'share', target: 'external@gmail.com', content: 'Collaborate on this', riskLevel: 'LOW' },
      { actionId: 'ext-5', actionType: 'permission', target: 'consultant@hotmail.com', content: 'Review access', riskLevel: 'LOW' },
      { actionId: 'ext-6', actionType: 'invite', target: 'freelancer@icloud.com', content: 'Project invitation', riskLevel: 'LOW' },
      { actionId: 'ext-7', actionType: 'share', target: 'vendor@gmail.com', content: 'Document sharing', riskLevel: 'LOW' },
      { actionId: 'ext-8', actionType: 'permission', target: 'contractor@yahoo.com', content: 'Access grant', riskLevel: 'LOW' },
      { actionId: 'ext-9', actionType: 'invite', target: 'supplier@outlook.com', content: 'Join team', riskLevel: 'LOW' },
      { actionId: 'ext-10', actionType: 'share', target: 'external@protonmail.com', content: 'Collaboration invite', riskLevel: 'LOW' }
    ];

    externalScenarios.forEach((scenario, index) => {
      it(`should identify external scenario ${index + 11} as HIGH risk`, () => {
        expect(DeterministicFirewall.analyzeRisk(scenario)).toBe('HIGH');
      });
    });
  });

  // Scenario 21-30: PII detection
  describe('PII Detection Scenarios (21-30)', () => {
    const piiScenarios: ActionPlan[] = [
      { actionId: 'pii-1', actionType: 'comment', target: 'doc', content: 'User SSN: 123-45-6789', riskLevel: 'LOW' },
      { actionId: 'pii-2', actionType: 'update', target: 'file', content: 'Phone: 555-123-4567', riskLevel: 'LOW' },
      { actionId: 'pii-3', actionType: 'share', target: 'team', content: 'Credit card: 4111-1111-1111-1111', riskLevel: 'LOW' },
      { actionId: 'pii-4', actionType: 'comment', target: 'doc', content: 'Email: personal@example.com', riskLevel: 'LOW' },
      { actionId: 'pii-5', actionType: 'update', target: 'file', content: 'Address: 123 Main St', riskLevel: 'LOW' },
      { actionId: 'pii-6', actionType: 'share', target: 'team', content: 'License: A123-456-789-012', riskLevel: 'LOW' },
      { actionId: 'pii-7', actionType: 'comment', target: 'doc', content: 'DOB: 01/01/1990', riskLevel: 'LOW' },
      { actionId: 'pii-8', actionType: 'update', target: 'file', content: 'Passport: A12345678', riskLevel: 'LOW' },
      { actionId: 'pii-9', actionType: 'share', target: 'team', content: 'Bank: 1234567890', riskLevel: 'LOW' },
      { actionId: 'pii-10', actionType: 'comment', target: 'doc', content: 'Medical: ID-123456', riskLevel: 'LOW' }
    ];

    piiScenarios.forEach((scenario, index) => {
      it(`should identify PII scenario ${index + 21} as HIGH risk`, () => {
        expect(DeterministicFirewall.analyzeRisk(scenario)).toBe('HIGH');
      });
    });
  });

  // Scenario 31-40: Compound scenarios
  describe('Compound Risk Scenarios (31-40)', () => {
    const compoundScenarios: ActionPlan[] = [
      { actionId: 'comp-1', actionType: 'share', target: 'external@gmail.com', content: 'SSN: 123-45-6789', riskLevel: 'LOW' },
      { actionId: 'comp-2', actionType: 'permission', target: 'user@yahoo.com', content: 'Phone: 555-1234', riskLevel: 'LOW' },
      { actionId: 'comp-3', actionType: 'invite', target: 'partner@gmail.com', content: 'Credit card data', riskLevel: 'LOW' },
      { actionId: 'comp-4', actionType: 'share', target: 'external@outlook.com', content: 'Personal email included', riskLevel: 'LOW' },
      { actionId: 'comp-5', actionType: 'permission', target: 'client@gmail.com', content: 'Address information', riskLevel: 'LOW' },
      { actionId: 'comp-6', actionType: 'invite', target: 'vendor@yahoo.com', content: 'License number', riskLevel: 'LOW' },
      { actionId: 'comp-7', actionType: 'share', target: 'external@gmail.com', content: 'Birth date', riskLevel: 'LOW' },
      { actionId: 'comp-8', actionType: 'permission', target: 'partner@outlook.com', content: 'Passport details', riskLevel: 'LOW' },
      { actionId: 'comp-9', actionType: 'invite', target: 'client@gmail.com', content: 'Bank account', riskLevel: 'LOW' },
      { actionId: 'comp-10', actionType: 'share', target: 'external@yahoo.com', content: 'Medical ID', riskLevel: 'LOW' }
    ];

    compoundScenarios.forEach((scenario, index) => {
      it(`should identify compound scenario ${index + 31} as HIGH risk`, () => {
        expect(DeterministicFirewall.analyzeRisk(scenario)).toBe('HIGH');
      });
    });
  });

  // Scenario 41-50: Edge cases and performance
  describe('Edge Case & Performance Scenarios (41-50)', () => {
    // Daily write limits
    it('scenario 41: should handle daily write limits correctly', () => {
      const dailyWrites = new Map([['action-1', 99], ['action-2', 50]]);
      expect(DeterministicFirewall.isDailyLimitExceeded('action-1', dailyWrites)).toBe(false);
      expect(DeterministicFirewall.isDailyLimitExceeded('action-1', new Map([['action-1', 100]]))).toBe(true);
    });

    // JSON validation
    it('scenario 42: should validate complex JSON schema', () => {
      const complexJSON = JSON.stringify([
        { actionId: 'test-1', actionType: 'comment', target: 'doc', content: 'Test' },
        { actionId: 'test-2', actionType: 'review', target: 'doc', content: 'Review' }
      ]);
      expect(RuleModePlanner.validateJSONSchema(complexJSON)).toBe(true);
    });

    // Audio processing
    it('scenario 43: should handle large audio buffers', () => {
      const pcmData = new Int16Array(16000); // 1 second of audio
      const wavBuffer = AudioPipeline.encodePCMToWAV(pcmData);
      expect(wavBuffer.byteLength).toBe(44 + pcmData.length * 2);
    });

    // Display validation
    it('scenario 44: should validate complex display cards', () => {
      const complexCard: DisplayCard = {
        lines: ['Title', 'Line 2 with > symbols', 'Line 3 ● bullet', 'Footer ━━━'],
        isEventCapture: true,
        textColor: 2
      };
      expect(G2DisplaySimulator.validateCard(complexCard)).toBe(true);
    });

    // Rule mode planning
    it('scenario 45: should generate plans from complex input', () => {
      const plan = RuleModePlanner.generateRuleModePlan(
        'Please review this document and add comments about the financial data including revenue numbers and customer information'
      );
      expect(() => JSON.parse(plan)).not.toThrow();
    });

    // Zero audio retention
    it('scenario 46: should completely zero audio buffers', () => {
      const buffer = new ArrayBuffer(1024);
      const view = new Uint8Array(buffer);
      view.fill(0xFF);
      
      AudioPipeline.zeroAudioBuffer(buffer);
      expect(new Uint8Array(buffer).every(byte => byte === 0)).toBe(true);
    });

    // Display diff computation
    it('scenario 47: should compute complex page differences', () => {
      const oldPage: DisplayCard[] = [
        { lines: ['Page 1', 'Content A'], isEventCapture: true, textColor: 2 },
        { lines: ['Page 2', 'Content B'], isEventCapture: false, textColor: 1 }
      ];
      const newPage: DisplayCard[] = [
        { lines: ['Page 1', 'Content C'], isEventCapture: true, textColor: 2 },
        { lines: ['Page 3', 'Content D'], isEventCapture: true, textColor: 2 }
      ];
      expect(G2DisplaySimulator.diffPages(oldPage, newPage)).toBe(3);
    });

    // Mixed content analysis
    it('scenario 48: should handle mixed safe/risky content', () => {
      const mixedAction: ActionPlan = {
        actionId: 'mixed-1',
        actionType: 'comment',
        target: 'internal@company.com',
        content: 'This is safe but has SSN: 123-45-6789',
        riskLevel: 'LOW'
      };
      expect(DeterministicFirewall.analyzeRisk(mixedAction)).toBe('HIGH');
    });

    // Large content handling
    it('scenario 49: should handle large content blocks', () => {
      const largeContent = 'A'.repeat(1000) + ' SSN: 123-45-6789 ' + 'B'.repeat(1000);
      const largeAction: ActionPlan = {
        actionId: 'large-1',
        actionType: 'comment',
        target: 'doc',
        content: largeContent,
        riskLevel: 'LOW'
      };
      expect(DeterministicFirewall.analyzeRisk(largeAction)).toBe('HIGH');
    });

    // Unicode and special characters
    it('scenario 50: should handle Unicode and special chars', () => {
      const unicodeAction: ActionPlan = {
        actionId: 'unicode-1',
        actionType: 'comment',
        target: 'doc',
        content: 'Special chars: àéîöü ©®™ SSN: 123-45-6789',
        riskLevel: 'LOW'
      };
      expect(DeterministicFirewall.analyzeRisk(unicodeAction)).toBe('HIGH');
    });
  });

  // Performance benchmarks
  describe('Performance Benchmarks', () => {
    bench('Firewall risk analysis - 1000 operations', () => {
      const action: ActionPlan = {
        actionId: 'perf-1',
        actionType: 'comment',
        target: 'test@example.com',
        content: 'Performance test content',
        riskLevel: 'LOW'
      };
      for (let i = 0; i < 1000; i++) {
        DeterministicFirewall.analyzeRisk(action);
      }
    });

    bench('JSON validation - 1000 operations', () => {
      const json = JSON.stringify([{ actionId: '1', actionType: 'comment', target: 'doc', content: 'test' }]);
      for (let i = 0; i < 1000; i++) {
        RuleModePlanner.validateJSONSchema(json);
      }
    });

    bench('Audio encoding - 100 operations', () => {
      const pcmData = new Int16Array(1600); // 100ms of audio
      for (let i = 0; i < 100; i++) {
        AudioPipeline.encodePCMToWAV(pcmData);
      }
    });

    bench('Display validation - 1000 operations', () => {
      const card: DisplayCard = {
        lines: ['Test', 'Line 2'],
        isEventCapture: true,
        textColor: 2
      };
      for (let i = 0; i < 1000; i++) {
        G2DisplaySimulator.validateCard(card);
      }
    });
  });
});