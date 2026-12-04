import { expect, test, vi } from 'vitest';
import { Store } from '../src/storage/store.js';
import { Runtime } from '../src/app/runtime.js';
import { Scheduler } from '../src/scheduler/scheduler.js';
import { createFinancialTools } from '../src/tools/registry.js';
import { runAgent } from '../src/agents/agent-loop.js';
test('monitoring creates one durable alert per crossing and queues bounded research', async () => {
  const store = new Store(), provider = createFinancialTools();
  const runner = vi.fn(async () => runAgent('x'.repeat(20000)));
  const runtime = new Runtime(store, provider, 'mock', runner), scheduler = new Scheduler(runtime);
  const id = store.saveWatchlist('Core', ['AAPL']);
  store.saveJob({ id: 'job', watchlistId: id, intervalMs: 60000, direction: 'above', threshold: 100, paused: false, nextRun: 0, status: 'ready' });
  await Promise.all([scheduler.tick(), scheduler.tick()]); await runtime.kick();
  expect(store.alerts()).toHaveLength(1); expect(store.jobRuns()).toHaveLength(1); expect(runner).toHaveBeenCalledTimes(1);
  await scheduler.tick(Date.now() + 120000); expect(store.alerts()).toHaveLength(1);
  expect(store.researches()[0]!.result?.terminationReason).toBe('context_exhausted');
  await scheduler.close(); await runtime.close(); store.close();
});
test('paused jobs and failed quotes do not invent alerts', async () => {
  const s = new Store(), tools = createFinancialTools(); const execute = vi.fn(async () => ({ name: 'get_stock_price', arguments: null, status: 'handler_error' as const, latencyMs: 0, result: { error: 'offline' } }));
  const r = new Runtime(s, { definitions: () => tools.definitions(), execute }, 'mock'), scheduler = new Scheduler(r);
  const w = s.saveWatchlist('Core', ['AAPL']); s.saveJob({ id: 'job', watchlistId: w, intervalMs: 60000, direction: 'above', threshold: 1, paused: true, nextRun: 0, status: 'ready' });
  await scheduler.tick(); expect(execute).not.toHaveBeenCalled(); s.saveJob({ ...s.jobs()[0]!, paused: false }); await scheduler.tick(); expect(s.alerts()).toHaveLength(0); expect(s.jobs()[0]!.status).toBe('provider_error');
  await scheduler.close(); await r.close(); s.close();
});
