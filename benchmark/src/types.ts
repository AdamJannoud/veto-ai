export interface BenchmarkResult {
  name: string;
  ops: number;
  mean: number;
  rme: number;
  samples: number;
}

export interface BenchmarkSuite {
  name: string;
  results: BenchmarkResult[];
}

export interface BenchmarkReport {
  timestamp: string;
  suites: BenchmarkSuite[];
  summary: {
    totalSuites: number;
    totalBenchmarks: number;
    avgOpsPerSecond: number;
  };
}

export interface ActionPlan {
  actionId: string;
  actionType: string;
  target: string;
  content: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface DisplayCard {
  lines: string[];
  isEventCapture: boolean;
  textColor: number;
}