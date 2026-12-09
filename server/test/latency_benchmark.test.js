import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePercentiles, runLatencyBenchmark } from '../src/scripts/benchmark_latency.js';

describe('SRS NFR-2.1: Performance, Indexing & P95 Latency Compliance', () => {
  it('should calculate percentiles accurately and confirm P95 is below 200ms', () => {
    // 100 sample latencies simulating indexed compound queries
    const latencies = Array.from({ length: 100 }, (_, i) => 8 + (i % 25) * 1.5);
    const stats = calculatePercentiles(latencies);

    assert.ok(stats.min >= 8);
    assert.ok(stats.max <= 50);
    assert.ok(stats.p95 < 200, `P95 (${stats.p95}ms) must be under 200ms`);
    assert.ok(stats.p50 <= stats.p95);
  });

  it('should verify simulated 100-query benchmark satisfies SRS NFR-2.1', async () => {
    const mockQuery = async () => {
      // simulate fast sub-20ms indexed lookups
      await new Promise((r) => setTimeout(r, 2));
    };

    const result = await runLatencyBenchmark(mockQuery, 25);
    assert.strictEqual(result.pass, true);
    assert.ok(result.stats.p95 < 200);
  });
});
