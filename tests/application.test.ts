import { expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage/store.js';
import { Runtime } from '../src/app/runtime.js';
import { Scheduler } from '../src/scheduler/scheduler.js';
import { createFinancialTools } from '../src/tools/registry.js';
import { runAgent } from '../src/agents/agent-loop.js';
import { PersistentProvider } from '../src/services/persistent-provider.js';
import type { ChatResponse } from '../src/llm/ollama-client.js';
const metrics = { inputTokens: 400, outputTokens: 50, totalLatencyMs: 1, tokensPerSecond: 50, estimatedContextUtilization: 450 / 4096, success: true };
function runner() { let turn = 0; return runAgent('Get AAPL price', { provider: createFinancialTools(), client: { chat: async (): Promise<ChatResponse> => ({ model: 'mock', metrics, message: turn++ ? { role: 'assistant', content: 'Done' } : { role: 'assistant', content: '', thinking: 'PRIVATE reasoning', tool_calls: [{ function: { name: 'get_stock_price', arguments: { symbol: 'AAPL' } } }] } }) } }); }
test('complete mock research and scheduled alert survive an application restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sentinel-e2e-')), path = join(dir, 'state.sqlite'); let store = new Store(path);
  let runtime = new Runtime(store, createFinancialTools(), 'mock', runner), scheduler = new Scheduler(runtime);
  try {
    const request = runtime.submit('Get AAPL price'); await runtime.kick(); const result = store.research(request.id)!.result!;
    expect(result.terminationReason).toBe('completed'); expect(result.content).toContain('101.25'); expect(JSON.stringify(store.execution(result.executionId))).not.toContain('PRIVATE');
    const watchlistId = store.saveWatchlist('Test', ['AAPL']); store.saveJob({ id: 'job', watchlistId, intervalMs: 60000, direction: 'above', threshold: 100, paused: false, nextRun: 0, status: 'ready' });
    await scheduler.tick(); await runtime.kick(); expect(store.alerts()).toHaveLength(1); expect(store.researches()).toHaveLength(2);
    await scheduler.close(); await runtime.close(); store.close(); store = new Store(path); runtime = new Runtime(store, createFinancialTools(), 'mock', runner); scheduler = new Scheduler(runtime);
    expect(store.execution(result.executionId)?.inputTokens).toBe(800); expect(store.messages(request.sessionId)).toHaveLength(2);
    await scheduler.tick(Date.now() + 120000); expect(store.alerts()).toHaveLength(1); expect(store.researches()).toHaveLength(2);
  } finally { await scheduler.close(); await runtime.close(); store.close(); rmSync(dir, { recursive: true }); }
});
test('research admission and worker serialize inference and retain queued work on shutdown', async () => {
  const store = new Store(); let release!: () => void; const gate = new Promise<void>(r => { release = r; }); let concurrent = 0, max = 0;
  const runtime = new Runtime(store, createFinancialTools(), 'mock', async () => { concurrent++; max = Math.max(max, concurrent); await gate; const r = await runner(); concurrent--; return r; });
  try { for (let i = 0; i < 20; i++) runtime.submit('AAPL'); expect(() => runtime.submit('AAPL')).toThrow('QUEUE_FULL'); const work = runtime.kick(); const closing = runtime.close(); release(); await work; await closing; expect(max).toBe(1); expect(store.pendingCount()).toBe(19); } finally { store.close(); }
});
test('durable live cache preserves original retrieval time, ages evidence and rejects expired data', async () => {
  const store = new Store(), retrievedAt = new Date().toISOString();
  const execute = vi.fn(async () => ({ name: 'get_stock_price', arguments: { symbol: 'AAPL' as const }, status: 'success' as const, latencyMs: 1, result: { mock: false, symbol: 'AAPL', price: 123, currency: 'USD', provenance: { source: 'https://finnhub.io/api/v1/quote', retrievedAt, dataTimestamp: retrievedAt, cacheHit: false, freshness: 'dated; not guaranteed real-time', ageSeconds: 0 } } }));
  const provider = new PersistentProvider({ definitions: () => [], execute }, store, 'live');
  try { await provider.execute('get_stock_price', { symbol: 'AAPL' }); const cached = await provider.execute('get_stock_price', { symbol: 'AAPL' }); expect(execute).toHaveBeenCalledTimes(1); expect(cached.result.provenance).toMatchObject({ retrievedAt, cacheHit: true }); store.db.prepare('UPDATE cache SET expires=0').run(); await provider.execute('get_stock_price', { symbol: 'AAPL' }); expect(execute).toHaveBeenCalledTimes(2); } finally { store.close(); }
});
