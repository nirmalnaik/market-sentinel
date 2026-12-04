import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';

export class DataError extends Error {
  constructor(public readonly code: string) { super(code); }
}
export interface Retrieved<T> { data: T; retrievedAt: string; cacheHit: boolean }
export class ProviderHttp {
  private cache = new Map<string, { value: Retrieved<unknown>; expires: number }>();
  private pending = new Map<string, Promise<Retrieved<unknown>>>();
  private nextAt = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private spacingMs: number, private timeoutMs = 10000) {}
  async get<T>(url: string, headers: Record<string, string>, schema: z.ZodType<T>, ttlMs: number, signal?: AbortSignal): Promise<Retrieved<T>> {
    if (signal?.aborted) throw new DataError('CANCELLED');
    const cached = this.cache.get(url);
    if (cached && cached.expires > Date.now()) return { ...structuredClone(cached.value), cacheHit: true } as Retrieved<T>;
    // Only coalesce uncancelled callers; one caller must not cancel another.
    const existing = !signal && this.pending.get(url);
    if (existing) return structuredClone(await existing) as Retrieved<T>;
    const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    const work = this.tail.catch(() => {}).then(async () => {
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          await delay(Math.max(0, this.nextAt - Date.now()), undefined, { signal: combined });
          this.nextAt = Date.now() + this.spacingMs;
          let response: Response;
          try { response = await fetch(url, { headers, signal: combined, redirect: 'error' }); }
          catch { if (!combined.aborted && attempt === 0) continue; throw new DataError('NETWORK_ERROR'); }
          if (response.status === 429 || response.status >= 500) {
            const retry = response.headers.get('retry-after');
            const wait = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 2000;
            const backoff = Number.isFinite(wait) ? Math.max(1000, wait) : 2000;
            this.nextAt = Math.max(this.nextAt, Date.now() + backoff);
            await response.body?.cancel();
            if (attempt === 0 && backoff <= 5000) continue;
            throw new DataError(response.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE');
          }
          if (!response.ok) {
            await response.body?.cancel();
            throw new DataError(response.status === 401 || response.status === 403 ? 'AUTH_OR_ENTITLEMENT' : response.status === 404 ? 'NO_DATA' : 'HTTP_ERROR');
          }
          let raw: unknown;
          try { raw = await response.json(); } catch { throw new DataError('MALFORMED_RESPONSE'); }
          const parsed = schema.safeParse(raw);
          if (!parsed.success) throw new DataError('MALFORMED_RESPONSE');
          const value = { data: parsed.data, retrievedAt: new Date().toISOString(), cacheHit: false };
          if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(url, { value, expires: Date.now() + ttlMs });
          return value;
        }
        throw new DataError('PROVIDER_UNAVAILABLE');
      } catch (error) {
        if (combined.aborted) throw new DataError(signal?.aborted ? 'CANCELLED' : 'TIMEOUT');
        throw error instanceof DataError ? error : new DataError('PROVIDER_ERROR');
      }
    });
    this.tail = work;
    if (!signal) this.pending.set(url, work);
    try { return structuredClone(await work); } finally { if (!signal) this.pending.delete(url); }
  }
}

export function provenance(source: string, retrievedAt: string, dataTimestamp: string | null, cacheHit: boolean) {
  return { source, retrievedAt, dataTimestamp, cacheHit, freshness: dataTimestamp ? 'dated; not guaranteed real-time' : 'source update time unknown; not real-time', ageSeconds: dataTimestamp ? Math.max(0, Math.floor((Date.now() - Date.parse(dataTimestamp)) / 1000)) : null };
}
