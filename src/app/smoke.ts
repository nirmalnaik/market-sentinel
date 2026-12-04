import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../storage/store.js';
import { McpFinancialProvider } from '../mcp/client/financial-provider.js';
import { Runtime } from './runtime.js';
import { createApi } from './api.js';
import { Scheduler } from '../scheduler/scheduler.js';

// Actual local model, deterministic financial fixtures, isolated disposable database.
const dir = mkdtempSync(join(tmpdir(), 'sentinel-smoke-')), path = join(dir, 'state.sqlite');
let store = new Store(path);
const provider = new McpFinancialProvider(10000, undefined, 'mock');
const runtime = new Runtime(store, provider, 'mock'), scheduler = new Scheduler(runtime), server = createApi(runtime);
try {
  await provider.connect();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('LISTEN_FAILED');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/research`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'Get AAPL price' }) });
  if (response.status !== 202) throw new Error('SUBMISSION_FAILED');
  const request = await response.json() as { id: string };
  await runtime.kick();
  const research = store.research(request.id)!;
  const researchPassed = research.status === 'completed' && research.result?.content.includes('101.25') && research.result.tools.length === 1;
  console.log(JSON.stringify({ check: 'HTTP research through MCP and local Ollama', passed: researchPassed, termination: research.result?.terminationReason }));
  const watchlistId = store.saveWatchlist('Smoke test', ['AAPL']);
  store.saveJob({ id: 'smoke-job', watchlistId, intervalMs: 60000, direction: 'above', threshold: 100, paused: false, nextRun: 0, status: 'ready' });
  await scheduler.tick(); await runtime.kick();
  const alert = store.alerts()[0]; const triggered = alert ? store.research(String(alert.researchId)) : undefined;
  const scheduledPassed = store.alerts().length === 1 && triggered?.status === 'completed' && triggered.result?.tools.some(t => t.name === 'get_company_profile') && triggered.result.tools.some(t => t.name === 'get_market_news');
  console.log(JSON.stringify({ check: 'Scheduled alert and agent research', passed: Boolean(scheduledPassed), termination: triggered?.result?.terminationReason }));
  await scheduler.close(); await runtime.close(); store.close(); store = new Store(path);
  const persisted = store.research(request.id)?.result?.executionId === research.result?.executionId && store.alerts().length === 1 && store.matched('smoke-job', 'AAPL');
  console.log(JSON.stringify({ check: 'Reopened database retains results, alerts and deduplication', passed: persisted }));
  if (!researchPassed || !scheduledPassed || !persisted) process.exitCode = 1;
} catch { console.error('FAIL application smoke: local service or workflow unavailable'); process.exitCode = 1; }
finally { await scheduler.close(); await runtime.close(); await provider.close(); await new Promise<void>(r => server.close(() => r())); store.close(); rmSync(dir, { recursive: true }); }
