import { afterEach, expect, test, vi } from 'vitest';
import { OllamaClient, OllamaError, readOllamaConfig } from '../src/llm/ollama-client.js';

const request = { messages: [{ role: 'user' as const, content: 'MOCK prompt' }] };
const body = { model: 'qwen3:4b', done: true, message: { role: 'assistant', content: 'MOCK answer' }, prompt_eval_count: 100, eval_count: 20, eval_duration: 2e9 };

test.each([
  { content: 'MARKET_SENTINEL_OK', thinking: 'MOCK reasoning' },
  { content: 'MOCK reasoning</think>MARKET_SENTINEL_OK' },
  { content: '<think>MOCK reasoning</think>MARKET_SENTINEL_OK' },
])('keeps structured or template-prefilled reasoning separate', async (message) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...body, message: { role: 'assistant', ...message } })));
  const result = await new OllamaClient().chat(request);
  expect(result.message.content).toBe('MARKET_SENTINEL_OK');
  expect(result.message.thinking).toBe('MOCK reasoning');
  expect(result.metrics.outputTokens).toBe(20);
});

test.each([
  { content: '<think>unfinished' },
  { content: 'a</think>b</think>c' },
  { content: 'a</think><think>b' },
  { content: 'a</think>b', thinking: 'conflicting' },
  { content: 'answer', thinking: 123 },
])('rejects malformed or ambiguous reasoning boundaries', async (message) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...body, message: { role: 'assistant', ...message } })));
  await expect(new OllamaClient().chat(request)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('does not extract an expected string from an incorrect final answer', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...body, message: { role: 'assistant', content: 'MOCK reasoning</think>Extra MARKET_SENTINEL_OK text' } })));
  const result = await new OllamaClient().chat(request);
  expect(result.message.content).toBe('Extra MARKET_SENTINEL_OK text');
  expect(result.message.content.trim() === 'MARKET_SENTINEL_OK').toBe(false);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

test('sends native chat options and computes metrics from mocked counters', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json(body));
  vi.stubGlobal('fetch', fetchMock);
  const response = await new OllamaClient(readOllamaConfig({})).chat({ messages: [
    { role: 'system', content: 'MOCK system' }, ...request.messages, { role: 'assistant', content: 'MOCK history' },
  ] });
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toBe('http://localhost:11434/api/chat');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toMatchObject({ model: 'qwen3:4b', stream: false, think: false, options: { num_ctx: 4096, temperature: 0.2 } });
  expect(response.metrics).toMatchObject({ inputTokens: 100, outputTokens: 20, tokensPerSecond: 10, estimatedContextUtilization: 120 / 4096, success: true });
  expect(response.metrics.totalLatencyMs).toBeGreaterThanOrEqual(0);
});

test.each([
  [404, { error: "model 'missing' not found" }, 'MODEL_UNAVAILABLE'],
  [404, { error: 'route not found' }, 'HTTP_ERROR'],
  [500, { error: 'sensitive MOCK prompt' }, 'HTTP_ERROR'],
  [200, { ...body, done: false }, 'INVALID_RESPONSE'],
  [200, { ...body, eval_count: -1 }, 'INVALID_RESPONSE'],
  [200, { ...body, message: { role: 'user', content: 'bad' } }, 'INVALID_RESPONSE'],
  [200, {}, 'INVALID_RESPONSE'],
])('handles status %s with invalid/error payload', async (status, payload, code) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(payload, { status })));
  try { await new OllamaClient().chat(request); throw new Error('Expected failure'); }
  catch (error) {
    expect(error).toBeInstanceOf(OllamaError);
    expect(error).toMatchObject({ code, metrics: { success: false, inputTokens: null, outputTokens: null } });
    expect(String(error)).not.toContain('sensitive');
  }
});

test('rejects malformed JSON', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{')));
  await expect(new OllamaClient().chat(request)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('handles an unavailable server', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
  await expect(new OllamaClient().chat(request)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
});

test('aborts timed-out requests', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
  })));
  const pending = expect(new OllamaClient({ ...readOllamaConfig({}), timeoutMs: 10 }).chat(request)).rejects.toMatchObject({ code: 'TIMEOUT', metrics: { success: false } });
  await vi.advanceTimersByTimeAsync(10);
  await pending;
});

test('validates configuration and honors environment overrides', () => {
  expect(readOllamaConfig({ LLM_CONTEXT_WINDOW: '8192', LLM_TEMPERATURE: '0', LLM_TIMEOUT_MS: '500', OLLAMA_MODEL: 'custom', OLLAMA_BASE_URL: 'http://127.0.0.1:11434' })).toMatchObject({ contextWindow: 8192, temperature: 0, timeoutMs: 500, model: 'custom' });
  for (const env of [{ LLM_CONTEXT_WINDOW: '0' }, { LLM_TIMEOUT_MS: 'bad' }, { LLM_TEMPERATURE: '-1' }]) expect(() => readOllamaConfig(env)).toThrow();
});

test('rejects empty requests without HTTP calls', async () => {
  const mock = vi.fn(); vi.stubGlobal('fetch', mock);
  await expect(new OllamaClient().chat({ messages: [] })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(mock).not.toHaveBeenCalled();
});

test('zero evaluation duration produces unknown throughput', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...body, eval_duration: 0 })));
  expect((await new OllamaClient().chat(request)).metrics.tokensPerSecond).toBeNull();
});
