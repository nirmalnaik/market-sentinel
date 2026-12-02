import { afterEach, expect, test, vi } from 'vitest';
import { extractFinancialIntent } from '../src/agents/financial-intent.js';
import { StructuredOutputError } from '../src/llm/structured-output.js';

const valid = { intent: 'stock_price', symbols: ['AAPL'], periodDays: null, requiresClarification: false };
function response(content: string) {
  return Response.json({ model: 'mock', done: true, message: { role: 'assistant', content }, prompt_eval_count: 10, eval_count: 5, eval_duration: 1e9 });
}
afterEach(() => vi.unstubAllGlobals());

test('sends schema at top level and returns validated intent with metrics', async () => {
  const mock = vi.fn().mockResolvedValue(response(JSON.stringify(valid)));
  vi.stubGlobal('fetch', mock);
  const result = await extractFinancialIntent('AAPL price');
  expect(result.data).toEqual(valid);
  expect(result.attempts).toMatchObject([{ jsonParsed: true, schemaValid: true, metrics: { inputTokens: 10 } }]);
  const sent = JSON.parse(mock.mock.calls[0]![1].body);
  expect(sent.format.type).toBe('object');
  expect(sent.format.additionalProperties).toBe(false);
  expect(sent.think).toBe(false);
});

test.each(['not JSON', JSON.stringify({ ...valid, periodDays: 0 }), JSON.stringify({ ...valid, intent: 'buy' }), JSON.stringify({ ...valid, extra: true })])('retries invalid output once', async (invalid) => {
  const mock = vi.fn().mockResolvedValueOnce(response(invalid)).mockResolvedValueOnce(response(JSON.stringify(valid)));
  vi.stubGlobal('fetch', mock);
  const result = await extractFinancialIntent('AAPL price');
  expect(result.attempts).toHaveLength(2);
  expect(result.attempts[0]!.schemaValid).toBe(false);
  expect(result.attempts[1]!.schemaValid).toBe(true);
  expect(mock).toHaveBeenCalledTimes(2);
});

test('exhaustion preserves both attempts without a third request', async () => {
  const mock = vi.fn().mockImplementation(() => response('{}'));
  vi.stubGlobal('fetch', mock);
  await expect(extractFinancialIntent('AAPL price')).rejects.toMatchObject({ attempts: [{ error: 'SCHEMA_VIOLATION' }, { error: 'SCHEMA_VIOLATION' }] });
  expect(mock).toHaveBeenCalledTimes(2);
});

test('transport failure is not retried and retains failure metrics', async () => {
  const mock = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', mock);
  await expect(extractFinancialIntent('AAPL price')).rejects.toBeInstanceOf(StructuredOutputError);
  expect(mock).toHaveBeenCalledTimes(1);
});

test.each([
  { intent: 'unsupported', symbols: [], periodDays: null, requiresClarification: false },
  { intent: 'stock_price', symbols: [], periodDays: null, requiresClarification: true },
])('preserves unsupported and missing-information responses', async (data) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(JSON.stringify(data))));
  expect((await extractFinancialIntent('MOCK query')).data).toEqual(data);
});
