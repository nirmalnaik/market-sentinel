import type { ToolProvider } from '../tools/provider.js';
import type { ToolExecution } from '../tools/registry.js';
import { argsSchema } from '../tools/registry.js';
import { liveResultSchemas } from './financial-data.js';
import { Store } from '../storage/store.js';

/** Cache only validated live evidence, never failures, never expired fallback. */
export class PersistentProvider implements ToolProvider {
  constructor(private inner: ToolProvider, private store: Store, readonly mode: 'mock' | 'live') {}
  definitions() { return this.inner.definitions(); }
  async execute(name: string, input: unknown, signal?: AbortSignal): Promise<ToolExecution> {
    const start = performance.now(), args = argsSchema.safeParse(input);
    const schema = liveResultSchemas.get(name);
    if (this.mode !== 'live' || !schema || !args.success || signal?.aborted) return this.inner.execute(name, input, signal);
    const key = `live:${name}:${args.data.symbol}`, cached = schema.safeParse(this.store.cacheGet(key));
    if (cached.success && cached.data.symbol === args.data.symbol) {
      const result = cached.data;
      const refresh = (p: unknown) => { if (p && typeof p === 'object' && 'dataTimestamp' in p) Object.assign(p, { cacheHit: true, ageSeconds: typeof p.dataTimestamp === 'string' ? Math.max(0, Math.floor((Date.now() - Date.parse(p.dataTimestamp)) / 1000)) : null }); };
      refresh(result.provenance); if (result.fundamentals && typeof result.fundamentals === 'object' && 'provenance' in result.fundamentals) refresh(result.fundamentals.provenance);
      return { name, arguments: args.data, status: 'success', result, latencyMs: performance.now() - start };
    }
    const outcome = await this.inner.execute(name, input, signal);
    if (outcome.status === 'success' && schema.safeParse(outcome.result).success) {
      const ttl = name === 'get_stock_price' ? 30000 : name === 'get_company_profile' ? 86400000 : name === 'get_market_news' ? 300000 : 3600000;
      const p = outcome.result.provenance as { retrievedAt: string };
      const remaining = ttl - (Date.now() - Date.parse(p.retrievedAt));
      if (remaining > 0) this.store.cachePut(key, outcome.result, remaining);
    }
    return outcome;
  }
}
