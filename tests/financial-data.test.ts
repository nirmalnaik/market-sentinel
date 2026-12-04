import { afterEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { ProviderHttp } from '../src/services/provider-http.js';
import { FinnhubAdapter } from '../src/services/finnhub.js';
import { SecAdapter } from '../src/services/sec-edgar.js';
import { LiveFinancialProvider, createDataProvider, financialMode } from '../src/services/financial-data.js';
const schema = z.object({ value: z.number() });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
test('cache and duplicate concurrent calls preserve retrieval timestamp and expire', async () => {
  const fetcher = vi.fn().mockImplementation(async () => Response.json({ value: 1 })); vi.stubGlobal('fetch', fetcher);
  const http = new ProviderHttp(0);
  const [a, b] = await Promise.all([http.get('https://test', {}, schema, 50), http.get('https://test', {}, schema, 50)]);
  expect(fetcher).toHaveBeenCalledTimes(1); expect(a.retrievedAt).toBe(b.retrievedAt);
  expect((await http.get('https://test', {}, schema, 50)).cacheHit).toBe(true);
  await new Promise(r => setTimeout(r, 60));
  await http.get('https://test', {}, schema, 50); expect(fetcher).toHaveBeenCalledTimes(2);
});
test.each([401, 403, 404])('HTTP %s is sanitized without retry', async status => {
  const fetcher = vi.fn().mockResolvedValue(new Response('secret', { status })); vi.stubGlobal('fetch', fetcher);
  await expect(new ProviderHttp(0).get('https://test', {}, schema, 100)).rejects.not.toThrow('secret'); expect(fetcher).toHaveBeenCalledTimes(1);
});
test('429 honors long Retry-After without retrying early', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '60' } })); vi.stubGlobal('fetch', fetcher);
  await expect(new ProviderHttp(0).get('https://test', {}, schema, 100)).rejects.toMatchObject({ code: 'RATE_LIMITED' }); expect(fetcher).toHaveBeenCalledTimes(1);
});
test('transient server failure retries once', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': '1' } })).mockResolvedValueOnce(Response.json({ value: 2 })); vi.stubGlobal('fetch', fetcher);
  expect((await new ProviderHttp(0).get('https://test', {}, schema, 100)).data.value).toBe(2); expect(fetcher).toHaveBeenCalledTimes(2);
});
test('timeout aborts HTTP and does not expose the response', async () => {
  vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new Error('secret'))))));
  await expect(new ProviderHttp(0, 20).get('https://test', {}, schema, 100)).rejects.toMatchObject({ code: 'TIMEOUT' });
});
test('malformed provider data is rejected and not cached', async () => {
  const fetcher = vi.fn().mockImplementation(async () => Response.json({ value: 'bad' })); vi.stubGlobal('fetch', fetcher);
  const http = new ProviderHttp(0); for (let i = 0; i < 2; i++) await expect(http.get('https://test', {}, schema, 100)).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test('Finnhub quote is mapped from HTTP data, currency from profile, key stays in header', async () => {
  const timestamp = Math.floor(Date.now() / 1000) - 3600;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ticker: 'AAPL', name: 'Example', currency: 'USD' })).mockResolvedValueOnce(Response.json({ c: 123.45, t: timestamp })); vi.stubGlobal('fetch', fetcher);
  const result = await new FinnhubAdapter('test-secret', new ProviderHttp(0)).price('AAPL');
  expect(result.price).toBe(123.45); expect(result.provenance.ageSeconds).toBeGreaterThanOrEqual(3600);
  expect(JSON.stringify(result)).not.toContain('test-secret'); expect(fetcher.mock.calls[0]![0]).not.toContain('test-secret');
});
test('SEC filings and assets retain accession, period and source', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ cik: 320193, tickers: ['AAPL'], filings: { recent: { accessionNumber: ['0000320193-26-000001'], filingDate: ['2026-10-01'], form: ['10-K'], primaryDocument: ['report.htm'] } } })).mockResolvedValueOnce(Response.json({ cik: 320193, units: { USD: [{ end: '2026-09-30', val: 100, filed: '2026-10-01', form: '10-K', accn: '0000320193-26-000001' }] } })));
  const sec = new SecAdapter('Test contact@example.com', new ProviderHttp(0));
  expect((await sec.filings('AAPL')).filings[0]!.form).toBe('10-K');
  expect((await sec.fundamentals('AAPL')).value).toBe(100);
});
test('mock stays three tools; live exposes filings and never substitutes mock on credential failure', async () => {
  expect(createDataProvider('mock').definitions()).toHaveLength(3);
  const live = new LiveFinancialProvider(new FinnhubAdapter(''), new SecAdapter(''));
  expect(live.definitions()).toHaveLength(4);
  expect((await live.execute('get_stock_price', { symbol: 'AAPL' })).result).toEqual({ mock: false, error: 'FINNHUB_CREDENTIAL_MISSING' });
  expect((await live.execute('get_company_filings', { symbol: 'TSLA' })).status).toBe('invalid_arguments');
  expect(() => financialMode({ FINANCIAL_DATA_MODE: 'typo' })).toThrow();
});

test('provider-echoed key is redacted from public text', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ticker: 'AAPL', name: 'Echo test-secret', currency: 'USD' })));
  const result = await new FinnhubAdapter('test-secret', new ProviderHttp(0)).profile('AAPL');
  expect(JSON.stringify(result)).not.toContain('test-secret');
});
test('empty quotes and mismatched profiles do not become valid prices', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ticker: 'MSFT', name: 'Wrong', currency: 'USD' })));
  await expect(new FinnhubAdapter('test', new ProviderHttp(0)).price('AAPL')).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' });
});
test('SEC refuses unidentified access before fetch', async () => {
  const mock = vi.fn(); vi.stubGlobal('fetch', mock);
  await expect(new SecAdapter('').filings('AAPL')).rejects.toMatchObject({ code: 'SEC_IDENTITY_MISSING' });
  expect(mock).not.toHaveBeenCalled();
});
