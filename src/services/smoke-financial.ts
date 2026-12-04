import { FinnhubAdapter } from './finnhub.js';
import { SecAdapter } from './sec-edgar.js';
import { DataError } from './provider-http.js';

// Opt-in network checks; validate provenance and schema, never fixed market prices.
let failed = false;
if (!process.env.FINNHUB_API_KEY) console.log('SKIP Finnhub: FINNHUB_API_KEY unavailable');
else {
  try {
    const adapter = new FinnhubAdapter(process.env.FINNHUB_API_KEY);
    for (const [name, operation] of [['profile', () => adapter.profile('AAPL')], ['quote', () => adapter.price('AAPL')], ['news', () => adapter.news('AAPL')]] as const) {
      const result = await operation();
      if (!result.provenance.source.startsWith('https://finnhub.io/') || !result.provenance.retrievedAt) throw new DataError('INVALID_PROVENANCE');
      console.log(`PASS Finnhub ${name}: provider response validated; no hardcoded price assertion`);
    }
  } catch (error) { failed = true; console.error('FAIL Finnhub:', error instanceof DataError ? error.code : 'VALIDATION_ERROR'); }
}
if (!process.env.SEC_USER_AGENT) console.log('SKIP SEC: identifying SEC_USER_AGENT unavailable');
else {
  try {
    const adapter = new SecAdapter(process.env.SEC_USER_AGENT);
    await adapter.filings('AAPL'); await adapter.fundamentals('AAPL');
    console.log('PASS SEC: filings and assets response validated');
  } catch (error) { failed = true; console.error('FAIL SEC:', error instanceof DataError ? error.code : 'VALIDATION_ERROR'); }
}
if (failed) process.exitCode = 1;
