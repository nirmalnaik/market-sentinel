import { afterEach, expect, test, vi } from 'vitest';
import { createFinancialTools, ToolRegistry } from '../src/tools/registry.js';
import { runToolFlow } from '../src/agents/tool-flow.js';
import { OllamaClient } from '../src/llm/ollama-client.js';

afterEach(() => vi.unstubAllGlobals());
const call = (name = 'get_stock_price', symbol = 'AAPL') => ({ function: { name, arguments: { symbol } } });
const response = (content: string, tool_calls?: unknown) => Response.json({ model: 'mock', done: true, message: { role: 'assistant', content, ...(tool_calls === undefined ? {} : { tool_calls }) }, prompt_eval_count: 10, eval_count: 5, eval_duration: 1e9 });

test('registers three schemas and deterministic mock handlers', () => {
  const registry = createFinancialTools();
  expect(registry.definitions()).toHaveLength(3);
  for (const definition of registry.definitions()) for (const symbol of ['AAPL', 'MSFT', 'NVDA']) {
    const result = registry.execute(definition.function.name, { symbol });
    expect(result.status).toBe('success'); expect(result.result.mock).toBe(true);
    expect(result.result).toEqual(registry.execute(definition.function.name, { symbol }).result);
  }
  expect(() => registry.register('get_stock_price', '', () => ({}))).toThrow();
});
test.each([{}, { symbol: 'TSLA' }, { symbol: 'AAPL', code: 'delete' }, { symbol: 42 }])('rejects invalid arguments', args => {
  expect(createFinancialTools().execute('get_stock_price', args).status).toBe('invalid_arguments');
});
test('unknown and prototype names never execute', () => {
  for (const name of ['buy_stock', '__proto__', 'constructor']) expect(createFinancialTools().execute(name, { symbol: 'AAPL' }).status).toBe('unknown_tool');
});
test('handler failures are sanitized', () => {
  const registry = new ToolRegistry(); registry.register('broken', '', () => { throw new Error('secret'); });
  expect(registry.execute('broken', { symbol: 'AAPL' })).toMatchObject({ status: 'handler_error', result: { mock: true, error: 'handler_error' } });
});
test('empty content calls survive transport and sequential conversation replay', async () => {
  const mock = vi.fn().mockResolvedValueOnce(response('', [call(), call('get_stock_price', 'MSFT')])).mockResolvedValueOnce(response('MOCK 101.25 and 202.50'));
  vi.stubGlobal('fetch', mock);
  const result = await runToolFlow('Compare AAPL and MSFT');
  expect(result.error).toBeNull(); expect(result.llmCallCount).toBe(2); expect(result.inputTokens).toBe(20);
  expect(result.tools.map(t => t.arguments?.symbol)).toEqual(['AAPL', 'MSFT']);
  const first = JSON.parse(mock.mock.calls[0]![1].body), second = JSON.parse(mock.mock.calls[1]![1].body);
  expect(first.tools).toHaveLength(3); expect(second.tools).toBeUndefined();
  expect(second.messages[2].tool_calls).toEqual([call(), call('get_stock_price', 'MSFT')]);
  expect(second.messages.slice(3).map((m: { role: string }) => m.role)).toEqual(['tool', 'tool']);
});
test('no tool calls uses one request', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('Which symbol?')));
  expect((await runToolFlow('Price?')).llmCallCount).toBe(1);
});
test('unknown tools return errors and further requests cannot create a loop', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response('', [call('buy_stock')])).mockResolvedValueOnce(response('', [call()])));
  const result = await runToolFlow('Buy AAPL');
  expect(result.tools[0]!.status).toBe('unknown_tool'); expect(result.error).toBe('FLOW_ERROR'); expect(result.llmCallCount).toBe(2);
});
test('malformed native tool call rejected', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('', [{ function: { name: 'get_stock_price', arguments: 'code' } }])));
  await expect(new OllamaClient().chat({ messages: [{ role: 'user', content: 'test' }] })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('assistant thinking is preserved in subsequent requests', async () => {
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ model: 'mock', done: true, message: { role: 'assistant', content: '', thinking: 'MOCK reasoning', tool_calls: [call()] }, prompt_eval_count: 10, eval_count: 5, eval_duration: 1e9 })).mockResolvedValueOnce(response('MOCK 101.25'));
  vi.stubGlobal('fetch', mock);
  await runToolFlow('AAPL price');
  expect(JSON.parse(mock.mock.calls[1]![1].body).messages[2].thinking).toBe('MOCK reasoning');
});

test('excess initial calls execute nothing', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('', Array.from({ length: 9 }, () => call()))));
  const result = await runToolFlow('MOCK request');
  expect(result.tools).toEqual([]); expect(result.llmCallCount).toBe(1); expect(result.error).toBe('FLOW_ERROR');
});

test('second LLM failure retains tool results and both attempt metrics', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response('', [call()])).mockRejectedValueOnce(new Error('offline')));
  const result = await runToolFlow('AAPL price');
  expect(result.tools[0]!.status).toBe('success'); expect(result.llmCallCount).toBe(2);
  expect(result.error).toBe('UNAVAILABLE'); expect(result.inputTokens).toBeNull();
});
