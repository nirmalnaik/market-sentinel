import { z } from 'zod';
import { argsSchema, createFinancialTools } from '../tools/registry.js';
import type { ToolExecution } from '../tools/registry.js';
import type { ToolProvider } from '../tools/provider.js';
import { FinnhubAdapter } from './finnhub.js';
import { SecAdapter } from './sec-edgar.js';
import { DataError } from './provider-http.js';

export function financialMode(env: NodeJS.ProcessEnv = process.env): 'mock' | 'live' {
  const mode = env.FINANCIAL_DATA_MODE ?? 'mock';
  if (mode !== 'mock' && mode !== 'live') throw new Error('Invalid financial data mode');
  return mode;
}
export const liveDefinitions = () => [
  ['get_stock_price', 'Retrieve a dated Finnhub quote; not guaranteed real-time.'],
  ['get_company_profile', 'Retrieve Finnhub company identity and currency.'],
  ['get_market_news', 'Retrieve up to two untrusted company news headlines from the last seven days.'],
  ['get_company_filings', 'Retrieve SEC recent filings and reported total assets, not current market values.'],
].map(([name, description]) => ({ type: 'function' as const, function: { name: name!, description: description!, parameters: z.toJSONSchema(argsSchema) } }));
const provenanceSchema = z.strictObject({ source: z.string().url(), retrievedAt: z.string().datetime(), dataTimestamp: z.string().nullable(), cacheHit: z.boolean(), freshness: z.string().max(100), ageSeconds: z.number().nonnegative().nullable() });
const base = { mock: z.literal(false), symbol: argsSchema.shape.symbol };
const p = { provenance: provenanceSchema };
export const liveErrorSchema = z.strictObject({ mock: z.literal(false), error: z.enum(['FINNHUB_CREDENTIAL_MISSING', 'SEC_IDENTITY_MISSING', 'AUTH_OR_ENTITLEMENT', 'RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'NETWORK_ERROR', 'TIMEOUT', 'CANCELLED', 'NO_DATA', 'HTTP_ERROR', 'MALFORMED_RESPONSE', 'SYMBOL_MISMATCH', 'INVALID_TIMESTAMP', 'INVALID_PROVIDER_DATA', 'PROVIDER_ERROR']) });
export const liveResultSchemas = new Map<string, z.ZodType<Record<string, unknown>>>([
  ['get_stock_price', z.strictObject({ ...base, price: z.number().positive(), currency: z.string().length(3), ...p })],
  ['get_company_profile', z.strictObject({ ...base, company: z.string().max(120), currency: z.string().length(3), ...p })],
  ['get_market_news', z.strictObject({ ...base, articles: z.array(z.strictObject({ headline: z.string().max(160), url: z.string().max(500), publishedAt: z.string().datetime() })).max(2), range: z.strictObject({ from: z.string().date(), to: z.string().date() }), ...p })],
  ['get_company_filings', z.strictObject({ ...base, filings: z.array(z.strictObject({ accession: z.string(), form: z.string(), filed: z.string().date(), url: z.string().url() })).max(2), ...p, fundamentals: z.strictObject({ metric: z.literal('us-gaap:Assets'), value: z.number(), currency: z.literal('USD'), periodEnd: z.string().date(), filed: z.string().date(), accession: z.string(), ...p }) })],
]);
export class LiveFinancialProvider implements ToolProvider {
  readonly mode = 'live' as const;
  constructor(private finnhub = new FinnhubAdapter(process.env.FINNHUB_API_KEY ?? ''), private sec = new SecAdapter(process.env.SEC_USER_AGENT ?? '')) {}
  definitions() { return liveDefinitions(); }
  async execute(name: string, input: unknown, signal?: AbortSignal): Promise<ToolExecution> {
    const start = performance.now(), args = argsSchema.safeParse(input);
    const finish = (status: ToolExecution['status'], result: Record<string, unknown>): ToolExecution => ({ name, arguments: args.success ? args.data : null, status, result, latencyMs: performance.now() - start });
    if (!liveResultSchemas.has(name)) return finish('unknown_tool', { mock: false, error: 'UNKNOWN_TOOL' });
    if (!args.success) return finish('invalid_arguments', { mock: false, error: 'UNSUPPORTED_OR_INVALID_SYMBOL' });
    try {
      const symbol = args.data.symbol;
      const data = name === 'get_stock_price' ? await this.finnhub.price(symbol, signal) : name === 'get_company_profile' ? await this.finnhub.profile(symbol, signal) : name === 'get_market_news' ? await this.finnhub.news(symbol, signal) : { ...await this.sec.filings(symbol, signal), fundamentals: await this.sec.fundamentals(symbol, signal) };
      const result = liveResultSchemas.get(name)!.parse({ mock: false, symbol, ...data });
      return finish('success', result);
    } catch (error) { return finish('handler_error', { mock: false, error: error instanceof DataError ? error.code : 'INVALID_PROVIDER_DATA' }); }
  }
}
let liveProvider: LiveFinancialProvider | undefined;
export function createDataProvider(mode = financialMode()): ToolProvider { return mode === 'mock' ? createFinancialTools() : (liveProvider ??= new LiveFinancialProvider()); }
