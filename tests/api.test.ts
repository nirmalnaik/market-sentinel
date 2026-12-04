import { expect, test } from 'vitest';
import { createApi } from '../src/app/api.js';
import { Store } from '../src/storage/store.js';
import { Runtime } from '../src/app/runtime.js';
import { createFinancialTools } from '../src/tools/registry.js';
import { runAgent } from '../src/agents/agent-loop.js';
test('REST research, validation, watchlists and origin boundary work end to end', async () => {
  const store = new Store(), runtime = new Runtime(store, createFinancialTools(), 'mock', () => runAgent('x'.repeat(20000)));
  const server = createApi(runtime); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const address = server.address(); if (!address || typeof address === 'string') throw Error(); const url = `http://127.0.0.1:${address.port}/api/`;
  const post = (path: string, data: unknown) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  try {
    expect((await post('research', { prompt: '' })).status).toBe(400);
    const response = await post('research', { prompt: 'Get AAPL price' }); expect(response.status).toBe(202); const request = await response.json() as { id: string }; await runtime.kick();
    const result = await (await fetch(url + 'research/' + request.id)).json() as { status: string; result: { terminationReason: string } }; expect(result.status).toBe('stopped'); expect(result.result.terminationReason).toBe('context_exhausted');
    expect((await post('watchlists', { name: 'Core', symbols: ['TSLA'] })).status).toBe(400); expect((await post('watchlists', { name: 'Core', symbols: ['AAPL'] })).status).toBe(201);
    expect((await fetch(url + 'watchlists', { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await fetch(url + 'executions/nope')).status).toBe(404);
    expect((await post('tools/shell', {})).status).toBe(404);
    const watchlistId = store.watchlists()[0]!.id;
    const job = { watchlistId, intervalMs: 60000, direction: 'above', threshold: 100, paused: false };
    expect((await post('jobs', { ...job, intervalMs: 1 })).status).toBe(400);
    const created = await (await post('jobs', job)).json() as { id: string };
    store.setMatched(created.id, 'AAPL', true);
    const update = (data: unknown) => fetch(url + 'jobs/' + created.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    expect((await update({ ...job, paused: true })).status).toBe(200); expect(store.matched(created.id, 'AAPL')).toBe(true);
    expect((await update({ ...job, threshold: 200 })).status).toBe(200); expect(store.matched(created.id, 'AAPL')).toBe(false);
  } finally { await runtime.close(); await new Promise<void>(r => server.close(() => r())); store.close(); }
});
