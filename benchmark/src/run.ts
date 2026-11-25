import { performance } from 'node:perf_hooks';
import { DeterministicFirewall } from './firewall.bench.js';
import { RuleModePlanner } from './planner.bench.js';
import { AudioPipeline } from './audio.bench.js';
import { G2DisplaySimulator } from './display.bench.js';
import type { ActionPlan, BenchmarkReport, BenchmarkResult, BenchmarkSuite, DisplayCard } from './types.js';

function measure(name: string, fn: () => void, iterations = 2000): BenchmarkResult {
  for (let i = 0; i < 50; i++) fn();
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const elapsedMs = performance.now() - start;
  const mean = elapsedMs / iterations;
  const ops = elapsedMs > 0 ? (iterations / elapsedMs) * 1000 : iterations * 1000;
  return { name, ops: Math.round(ops), mean: Number(mean.toFixed(4)), rme: 0, samples: iterations };
}

function runAll(): BenchmarkReport {
  const safeAction: ActionPlan = {
    actionId: 'bench-1',
    actionType: 'comment',
    target: 'internal@company.com',
    content: 'Safe content',
    riskLevel: 'LOW',
  };
  const externalAction: ActionPlan = {
    actionId: 'bench-2',
    actionType: 'permission',
    target: 'user@gmail.com',
    content: 'External share',
    riskLevel: 'LOW',
  };
  const dailyWrites = new Map<string, number>([['bench-1', 50]]);
  const validJSON = JSON.stringify([{ actionId: '1', actionType: 'comment', target: 'doc', content: 'ok' }]);
  const pcmData = new Int16Array(1600);
  const validCard: DisplayCard = { lines: ['Valid card', 'Line 2'], isEventCapture: true, textColor: 2 };
  const nextCard: DisplayCard = { lines: ['Updated card', 'Line 2'], isEventCapture: true, textColor: 2 };

  const suites: BenchmarkSuite[] = [
    {
      name: 'Firewall & Zero Write Authority',
      results: [
        measure('Safe write risk analysis', () => { DeterministicFirewall.analyzeRisk(safeAction); }),
        measure('External domain risk analysis', () => { DeterministicFirewall.analyzeRisk(externalAction); }),
        measure('Daily write limit check', () => { DeterministicFirewall.isDailyLimitExceeded('bench-1', dailyWrites); }),
      ],
    },
    {
      name: 'Planner & Rule-Mode',
      results: [
        measure('Strict JSON schema validation', () => { RuleModePlanner.validateJSONSchema(validJSON); }),
        measure('Rule-mode plan generation', () => { RuleModePlanner.generateRuleModePlan('Please review and comment'); }),
      ],
    },
    {
      name: 'Audio Pipeline',
      results: [
        measure('PCM-to-WAV encoding (100ms)', () => { AudioPipeline.encodePCMToWAV(pcmData); }, 500),
        measure('Immediate buffer zeroing', () => {
          const buf = new ArrayBuffer(256);
          AudioPipeline.zeroAudioBuffer(buf);
        }),
      ],
    },
    {
      name: 'G2 Display Invariants',
      results: [
        measure('Card invariant validation', () => { G2DisplaySimulator.validateCard(validCard); }),
        measure('Page diff computation', () => { G2DisplaySimulator.diffPages([validCard], [nextCard]); }),
      ],
    },
  ];

  const allResults = suites.flatMap(s => s.results);
  const avgOpsPerSecond = Math.round(allResults.reduce((acc, r) => acc + r.ops, 0) / allResults.length);

  return {
    timestamp: new Date().toISOString(),
    suites,
    summary: {
      totalSuites: suites.length,
      totalBenchmarks: allResults.length,
      avgOpsPerSecond,
    },
  };
}

const report = runAll();
console.log(JSON.stringify(report, null, 2));
