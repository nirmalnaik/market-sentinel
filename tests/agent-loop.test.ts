import { afterEach, expect, test, vi } from 'vitest';
import { runAgent, readAgentLimits } from '../src/agents/agent-loop.js';
import type { ChatResponse, ToolCall } from '../src/llm/ollama-client.js';
import { ToolRegistry } from '../src/tools/registry.js';
const limits = { ...readAgentLimits({}), contextWindow: 20000 };
const call = (name = 'get_stock_price', symbol = 'AAPL'): ToolCall => ({ function: { name, arguments: { symbol } } });
const response = (tool_calls: ToolCall[] = [], content = 'MOCK final'): ChatResponse => ({ model: 'mock', message: { role: 'assistant', content, tool_calls }, metrics: { inputTokens: 10, outputTokens: 5, totalLatencyMs: 1, tokensPerSecond: 5, estimatedContextUtilization: 0.01, success: true } });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('single-step response and observability exclude private reasoning', async () => {
  const r = response(); r.message.thinking = 'private';
  const result = await runAgent('Hello', { limits, client: { chat: vi.fn().mockResolvedValue(r) } });
  expect(result.terminationReason).toBe('completed'); expect(result.iterations).toHaveLength(1);
  expect(result.executionId).toBeTruthy(); expect(JSON.stringify(result)).not.toContain('private');
});
test('multi-step requests preserve history and return grounded evidence instead of hallucinated prices', async () => {
  const chat = vi.fn().mockResolvedValueOnce(response([call()])).mockResolvedValueOnce(response([call('get_company_profile')])).mockResolvedValueOnce(response([], 'AAPL costs 999999 dollars'));
  const result = await runAgent('AAPL research', { limits, client: { chat } });
  expect(result.terminationReason).toBe('completed'); expect(result.tools).toHaveLength(2);
  expect(result.content).toContain('101.25'); expect(result.content).not.toContain('999999');
  expect(result.inputTokens).toBe(30); expect(chat.mock.calls[2]![0].messages.filter((m: { role: string }) => m.role === 'tool')).toHaveLength(2);
});
test('multiple calls in one turn execute sequentially', async () => {
  const chat = vi.fn().mockResolvedValueOnce(response([call(), call('get_stock_price', 'MSFT')])).mockResolvedValueOnce(response());
  const result = await runAgent('Compare', { limits, client: { chat } });
  expect(result.tools.map(t => t.arguments?.symbol)).toEqual(['AAPL', 'MSFT']);
});
test.each([call('unknown'), call('get_stock_price', 'TSLA')])('invalid tools never supply invented facts and permit correction', async bad => {
  const chat = vi.fn().mockResolvedValueOnce(response([bad])).mockResolvedValueOnce(response([call()])).mockResolvedValueOnce(response([], 'TSLA is 500'));
  const result = await runAgent('test', { limits, client: { chat } });
  expect(result.terminationReason).toBe('tool_failure'); expect(result.tools[1]!.status).toBe('success');
  expect(result.content).toContain('Tool failed'); expect(result.content).not.toContain('500');
});
test('handler failure is surfaced without financial fabrication', async () => {
  const registry = new ToolRegistry(); registry.register('get_stock_price', 'mock', () => { throw new Error('secret'); });
  const chat = vi.fn().mockResolvedValueOnce(response([call()])).mockResolvedValueOnce(response());
  const result = await runAgent('test', { limits, registry, client: { chat } });
  expect(result.terminationReason).toBe('tool_failure'); expect(result.content).not.toContain('secret');
});
test('iteration limit', async () => {
  const result = await runAgent('test', { limits: { ...limits, maxIterations: 1 }, client: { chat: vi.fn().mockResolvedValue(response([call()])) } });
  expect(result.terminationReason).toBe('iteration_limit'); expect(result.content).toBe('');
});
test('tool budget rejects an entire oversized batch', async () => {
  const result = await runAgent('test', { limits: { ...limits, maxTools: 1 }, client: { chat: vi.fn().mockResolvedValue(response([call(), call('get_stock_price', 'MSFT')])) } });
  expect(result.terminationReason).toBe('tool_limit'); expect(result.tools).toHaveLength(0);
});
test('repeated calls across turns and within a batch stop', async () => {
  const chat = vi.fn().mockResolvedValue(response([call()]));
  expect((await runAgent('test', { limits, client: { chat } })).terminationReason).toBe('repeated_call');
  const result = await runAgent('test', { limits, client: { chat: vi.fn().mockResolvedValue(response([call(), call()])) } });
  expect(result.terminationReason).toBe('repeated_call'); expect(result.tools).toHaveLength(0);
});
test('context exhausted before inference', async () => {
  const chat = vi.fn();
  const result = await runAgent('x'.repeat(30000), { limits, client: { chat } });
  expect(result.terminationReason).toBe('context_exhausted'); expect(chat).not.toHaveBeenCalled();
});
test('context warning and output reservation are recorded', async () => {
  const chat = vi.fn().mockResolvedValue(response());
  const result = await runAgent('test', { limits: { ...limits, warningThreshold: 0.01 }, client: { chat } });
  expect(result.iterations[0]!.contextWarning).toBe(true); expect(chat.mock.calls[0]![0].maxOutputTokens).toBe(1024);
});
test('overall deadline aborts real client HTTP request', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('abort'))))));
  const pending = runAgent('test', { limits: { ...limits, timeoutMs: 10 } });
  await vi.advanceTimersByTimeAsync(10);
  const result = await pending; expect(result.terminationReason).toBe('deadline'); expect(result.inputTokens).toBeNull();
});
test('invalid limits rejected', () => {
  expect(() => readAgentLimits({ AGENT_MAX_ITERATIONS: '0' })).toThrow();
});

test('truncated unmarked reasoning never becomes final content', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ model: 'mock', done: true, done_reason: 'length', message: { role: 'assistant', content: 'PRIVATE unfinished reasoning' }, prompt_eval_count: 10, eval_count: 1024, eval_duration: 1e9 })));
  const result = await runAgent('test', { limits });
  expect(result.terminationReason).toBe('llm_error'); expect(result.content).toBe('');
  expect(JSON.stringify(result)).not.toContain('PRIVATE'); expect(result.outputTokens).toBe(1024);
});

test('growing history stops before another inference', async () => {
  const first = response([call()]); first.message.content = 'x'.repeat(21000);
  const chat = vi.fn().mockResolvedValue(first);
  const result = await runAgent('test', { limits, client: { chat } });
  expect(result.terminationReason).toBe('context_exhausted'); expect(chat).toHaveBeenCalledTimes(1);
  expect(result.tools).toHaveLength(1);
});

test('actual server token count can stop execution before tools', async () => {
  const first = response([call()]); first.metrics.inputTokens = limits.contextWindow;
  const result = await runAgent('test', { limits, client: { chat: vi.fn().mockResolvedValue(first) } });
  expect(result.terminationReason).toBe('context_exhausted'); expect(result.tools).toHaveLength(0);
});
