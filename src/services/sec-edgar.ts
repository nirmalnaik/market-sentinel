import { z } from 'zod';
import { DataError, ProviderHttp, provenance } from './provider-http.js';
const ciks: Record<string, string> = { AAPL: '0000320193', MSFT: '0000789019', NVDA: '0001045810' };
const filingsSchema = z.object({ cik: z.union([z.string(), z.number()]), tickers: z.array(z.string()), filings: z.object({ recent: z.object({ accessionNumber: z.array(z.string().regex(/^\d{10}-\d{2}-\d{6}$/)), filingDate: z.array(z.string().date()), form: z.array(z.string()), primaryDocument: z.array(z.string()) }) }) });
const assetsSchema = z.object({ cik: z.number(), units: z.object({ USD: z.array(z.object({ end: z.string().date(), val: z.number().finite(), filed: z.string().date(), form: z.string(), accn: z.string() })) }) });
export class SecAdapter {
  constructor(private identity: string, private http = new ProviderHttp(500)) {}
  private get<T>(url: string, schema: z.ZodType<T>, signal?: AbortSignal) {
    if (!/\S+@\S+\.\S+/.test(this.identity) || /[\r\n]/.test(this.identity)) throw new DataError('SEC_IDENTITY_MISSING');
    return this.http.get(url, { 'User-Agent': this.identity, Accept: 'application/json' }, schema, 3600000, signal);
  }
  async filings(symbol: string, signal?: AbortSignal) {
    const cik = ciks[symbol]; if (!cik) throw new DataError('UNSUPPORTED_SYMBOL');
    const url = `https://data.sec.gov/submissions/CIK${cik}.json`;
    const r = await this.get(url, filingsSchema, signal);
    if (Number(r.data.cik) !== Number(cik) || !r.data.tickers.includes(symbol)) throw new DataError('SYMBOL_MISMATCH');
    const f = r.data.filings.recent;
    if (![f.form, f.filingDate, f.primaryDocument].every(a => a.length === f.accessionNumber.length)) throw new DataError('MALFORMED_RESPONSE');
    const filings = f.accessionNumber.map((accession, i) => ({ accession, form: f.form[i]!, filed: f.filingDate[i]!, url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll('-', '')}/${encodeURIComponent(f.primaryDocument[i]!)}` })).filter(f => ['10-K', '10-Q', '8-K'].includes(f.form)).sort((a, b) => b.filed.localeCompare(a.filed)).slice(0, 2);
    return { filings, provenance: provenance(url, r.retrievedAt, filings[0]?.filed ?? null, r.cacheHit) };
  }
  async fundamentals(symbol: string, signal?: AbortSignal) {
    const cik = ciks[symbol]; if (!cik) throw new DataError('UNSUPPORTED_SYMBOL');
    const url = `https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/Assets.json`;
    const r = await this.get(url, assetsSchema, signal);
    if (r.data.cik !== Number(cik)) throw new DataError('SYMBOL_MISMATCH');
    const fact = r.data.units.USD.filter(f => ['10-K', '10-Q'].includes(f.form)).sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
    if (!fact) throw new DataError('NO_DATA');
    return { metric: 'us-gaap:Assets', value: fact.val, currency: 'USD', periodEnd: fact.end, filed: fact.filed, accession: fact.accn, provenance: provenance(url, r.retrievedAt, fact.end, r.cacheHit) };
  }
}
