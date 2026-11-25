import { describe, it, expect } from 'vitest';
import { DeterministicFirewall } from './firewall.bench';
import { RuleModePlanner } from './planner.bench';
import { AudioPipeline } from './audio.bench';
import { G2DisplaySimulator } from './display.bench';
import type { ActionPlan, DisplayCard } from './types';

describe('Benchmark Suite Validation', () => {
  describe('Firewall Benchmarks', () => {
    const safeAction: ActionPlan = {
      actionId: 'test-1',
      actionType: 'comment',
      target: 'internal@company.com',
      content: 'Safe content',
      riskLevel: 'LOW'
    };
    
    const externalAction: ActionPlan = {
      actionId: 'test-2',
      actionType: 'permission',
      target: 'user@gmail.com',
      content: 'External content',
      riskLevel: 'LOW'
    };

    it('should correctly identify safe actions', () => {
      expect(DeterministicFirewall.analyzeRisk(safeAction)).toBe('LOW');
    });

    it('should correctly identify external domain actions', () => {
      expect(DeterministicFirewall.analyzeRisk(externalAction)).toBe('HIGH');
    });

    it('should handle daily write limits correctly', () => {
      const dailyWrites = new Map([['test-action', 99]]);
      expect(DeterministicFirewall.isDailyLimitExceeded('test-action', dailyWrites)).toBe(false);
      expect(DeterministicFirewall.isDailyLimitExceeded('test-action', new Map([['test-action', 100]]))).toBe(true);
    });
  });

  describe('Planner Benchmarks', () => {
    const validJSON = JSON.stringify([{
      actionId: 'test-1',
      actionType: 'comment',
      target: 'document',
      content: 'Test'
    }]);

    it('should validate correct JSON schema', () => {
      expect(RuleModePlanner.validateJSONSchema(validJSON)).toBe(true);
    });

    it('should reject invalid JSON', () => {
      expect(RuleModePlanner.validateJSONSchema('invalid')).toBe(false);
    });

    it('should generate rule-mode plans', () => {
      const plan = RuleModePlanner.generateRuleModePlan('This needs review and comments');
      expect(() => JSON.parse(plan)).not.toThrow();
    });
  });

  describe('Audio Benchmarks', () => {
    it('should encode PCM to WAV correctly', () => {
      const pcmData = new Int16Array([1000, -1000, 2000, -2000]);
      const wavBuffer = AudioPipeline.encodePCMToWAV(pcmData);
      expect(wavBuffer.byteLength).toBe(44 + pcmData.length * 2);
    });

    it('should zero audio buffers completely', () => {
      const buffer = new ArrayBuffer(16);
      const view = new Uint8Array(buffer);
      view.fill(0xFF);
      
      AudioPipeline.zeroAudioBuffer(buffer);
      
      const zeroView = new Uint8Array(buffer);
      expect(zeroView.every(byte => byte === 0)).toBe(true);
    });
  });

  describe('Display Benchmarks', () => {
    const validCard: DisplayCard = {
      lines: ['Valid card', 'Line 2', 'Line 3'],
      isEventCapture: true,
      textColor: 2
    };

    const invalidCard: DisplayCard = {
      lines: ['This line is way too long and exceeds the maximum character limit of 42 characters'],
      isEventCapture: false,
      textColor: 5
    };

    it('should validate compliant cards', () => {
      expect(G2DisplaySimulator.validateCard(validCard)).toBe(true);
    });

    it('should reject non-compliant cards', () => {
      expect(G2DisplaySimulator.validateCard(invalidCard)).toBe(false);
    });

    it('should identify safe glyphs', () => {
      expect(G2DisplaySimulator.isSafeGlyph('>')).toBe(true);
      expect(G2DisplaySimulator.isSafeGlyph('●')).toBe(true);
      expect(G2DisplaySimulator.isSafeGlyph('A')).toBe(false);
    });

    it('should compute page differences correctly', () => {
      const oldPage = [validCard];
      const newPage = [{ ...validCard, lines: ['Modified card', 'Line 2', 'Line 3'] }];
      expect(G2DisplaySimulator.diffPages(oldPage, newPage)).toBe(1);
    });
  });
});