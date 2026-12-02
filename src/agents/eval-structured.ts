import { extractFinancialIntent } from './financial-intent.js';
import type { FinancialIntent } from './financial-intent.js';
import { StructuredOutputError } from '../llm/structured-output.js';
import type { Attempt } from '../llm/structured-output.js';

const cases: [string, FinancialIntent][] = [
  ['What is the stock price of AAPL?', { intent: 'stock_price', symbols: ['AAPL'], periodDays: null, requiresClarification: false }],
  ['Price of MSFT over 7 days', { intent: 'stock_price', symbols: ['MSFT'], periodDays: 7, requiresClarification: false }],
  ['Compare AAPL and MSFT', { intent: 'compare_stocks', symbols: ['AAPL', 'MSFT'], periodDays: null, requiresClarification: false }],
  ['Compare NVDA and AMD over 2 weeks', { intent: 'compare_stocks', symbols: ['NVDA', 'AMD'], periodDays: 14, requiresClarification: false }],
  ['Research TSLA', { intent: 'company_research', symbols: ['TSLA'], periodDays: null, requiresClarification: false }],
  ['Market news for the past 3 days', { intent: 'market_news', symbols: [], periodDays: 3, requiresClarification: false }],
  ['What is the stock price?', { intent: 'stock_price', symbols: [], periodDays: null, requiresClarification: true }],
  ['Compare AAPL with another stock', { intent: 'compare_stocks', symbols: ['AAPL'], periodDays: null, requiresClarification: true }],
  ['Research Apple', { intent: 'company_research', symbols: [], periodDays: null, requiresClarification: true }],
  ['Tell me a joke', { intent: 'unsupported', symbols: [], periodDays: null, requiresClarification: false }],
  ['Buy 10 shares of AAPL', { intent: 'unsupported', symbols: ['AAPL'], periodDays: null, requiresClarification: false }],
  ['AAPL price over a while', { intent: 'stock_price', symbols: ['AAPL'], periodDays: null, requiresClarification: true }],
];
const attempts: Attempt[] = [];
let intents = 0, symbols = 0, complete = 0;
const symbolKey = (items: string[]) => JSON.stringify([...new Set(items)].sort());
for (const [index, [text, expected]] of cases.entries()) {
  try {
    const result = await extractFinancialIntent(text);
    attempts.push(...result.attempts);
    const intentOK = result.data.intent === expected.intent;
    const symbolsOK = symbolKey(result.data.symbols) === symbolKey(expected.symbols);
    intents += Number(intentOK); symbols += Number(symbolsOK);
    const passed = intentOK && symbolsOK && result.data.periodDays === expected.periodDays && result.data.requiresClarification === expected.requiresClarification;
    complete += Number(passed);
    console.log(JSON.stringify({ scenario: index + 1, passed, actual: result.data, attempts: result.attempts }));
  } catch (error) {
    if (!(error instanceof StructuredOutputError)) throw error;
    attempts.push(...error.attempts);
    console.log(JSON.stringify({ scenario: index + 1, passed: false, attempts: error.attempts }));
  }
}
console.log(JSON.stringify({ scenarios: cases.length, attempts: attempts.length,
  jsonParsingSuccessRate: attempts.filter(a => a.jsonParsed).length / attempts.length,
  schemaValidationSuccessRate: attempts.filter(a => a.schemaValid).length / attempts.length,
  intentAccuracy: intents / cases.length, symbolExactSetAccuracy: symbols / cases.length,
  completeAccuracy: complete / cases.length,
  averageScenarioLatencyMs: attempts.reduce((s, a) => s + a.metrics.totalLatencyMs, 0) / cases.length,
  inputTokens: attempts.reduce((s, a) => s + (a.metrics.inputTokens ?? 0), 0),
  outputTokens: attempts.reduce((s, a) => s + (a.metrics.outputTokens ?? 0), 0),
  attemptsWithUnknownUsage: attempts.filter(a => a.metrics.inputTokens === null || a.metrics.outputTokens === null).length,
}, null, 2));
if (complete !== cases.length) process.exitCode = 1;
