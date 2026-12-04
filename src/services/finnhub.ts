import { z } from 'zod';
import { DataError, ProviderHttp, provenance } from './provider-http.js';
const profileSchema = z.object({ ticker: z.string().min(1), name: z.string().min(1), currency: z.string().regex(/^[A-Z]{3}$/) });
const quoteSchema = z.object({ c: z.number().positive(), t: z.number().int().positive() });
const newsSchema = z.array(z.object({ headline: z.string(), datetime: z.number().int().positive(), url: z.string().url() }));
export class FinnhubAdapter {
  constructor(private key: string, private http = new ProviderHttp(1100)) {}
  private publicText(value: string) { return this.key ? value.replaceAll(this.key, '[redacted]') : value; }
  private get<T>(path: string, schema: z.ZodType<T>, ttl: number, signal?: AbortSignal) {
    if (!this.key.trim()) throw new DataError('FINNHUB_CREDENTIAL_MISSING');
    return this.http.get('https://finnhub.io/api/v1/' + path, { 'X-Finnhub-Token': this.key }, schema, ttl, signal);
  }
  async profile(symbol: string, signal?: AbortSignal) {
    const r = await this.get('stock/profile2?symbol=' + encodeURIComponent(symbol), profileSchema.refine(p => p.ticker === symbol), 86400000, signal);
    if (r.data.ticker !== symbol) throw new DataError('SYMBOL_MISMATCH');
    return { company: this.publicText(r.data.name).slice(0, 120), currency: r.data.currency, provenance: provenance('https://finnhub.io/api/v1/stock/profile2', r.retrievedAt, null, r.cacheHit) };
  }
  async price(symbol: string, signal?: AbortSignal) {
    const profile = await this.profile(symbol, signal);
    const r = await this.get('quote?symbol=' + encodeURIComponent(symbol), quoteSchema, 30000, signal);
    const timestamp = new Date(r.data.t * 1000);
    if (!Number.isFinite(timestamp.getTime()) || timestamp.getTime() > Date.now() + 300000) throw new DataError('INVALID_TIMESTAMP');
    return { price: r.data.c, currency: profile.currency, provenance: provenance('https://finnhub.io/api/v1/quote', r.retrievedAt, timestamp.toISOString(), r.cacheHit) };
  }
  async news(symbol: string, signal?: AbortSignal) {
    await this.profile(symbol, signal);
    const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const r = await this.get(`company-news?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}`, newsSchema, 300000, signal);
    if (r.data.some(a => a.datetime * 1000 > Date.now() + 300000)) throw new DataError('INVALID_TIMESTAMP');
    const articles = r.data.filter(a => /^https?:\/\//.test(a.url)).sort((a, b) => b.datetime - a.datetime).slice(0, 2).map(a => ({ headline: this.publicText(a.headline).slice(0, 160), url: this.publicText(a.url).slice(0, 500), publishedAt: new Date(a.datetime * 1000).toISOString() }));
    return { articles, range: { from, to }, provenance: provenance('https://finnhub.io/api/v1/company-news', r.retrievedAt, articles[0]?.publishedAt ?? null, r.cacheHit) };
  }
}
