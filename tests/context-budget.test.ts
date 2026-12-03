import { expect, test, vi } from 'vitest';
import { ContextBudget } from '../src/llm/context-budget.js';
import { readAgentLimits, runAgent } from '../src/agents/agent-loop.js';
import type { ChatMessage, ChatResponse } from '../src/llm/ollama-client.js';

test('anchors to prompt measurement, counts only added history and margin', () => {
  const budget = new ContextBudget();
  const messages: ChatMessage[] = [{ role: 'user', content: 'test' }];
  budget.observe(messages, [], 635);
  expect(budget.estimate(messages, [])).toEqual({ inputTokens: 763, source: 'measured_prefix' });
  const extra: ChatMessage = { role: 'tool', tool_name: 'test', content: '{"mock":true}' };
  expect(budget.estimate([...messages, extra], []).inputTokens).toBe(635 + Buffer.byteLength(JSON.stringify(extra)) + 32 + 128);
});
test('changed history, definitions or missing measurements use cold fallback', () => {
  const budget = new ContextBudget();
  const messages: ChatMessage[] = [{ role: 'user', content: 'test' }];
  budget.observe(messages, [], 10);
  expect(budget.estimate([{ role: 'user', content: 'changed' }], []).source).toBe('byte_fallback');
  expect(budget.estimate(messages, [{ type: 'function', function: { name: 'test', description: '', parameters: {} } }]).source).toBe('byte_fallback');
  budget.observe(messages, [], null);
  expect(budget.estimate(messages, []).source).toBe('byte_fallback');
});
test('cumulative consumption can exceed 4096 while current requests fit; reasoning is omitted', async () => {
  const response = (name?: string): ChatResponse => ({ model: 'mock', message: { role: 'assistant', content: name ? '' : 'MOCK done', thinking: 'PRIVATE'.repeat(5000), ...(name ? { tool_calls: [{ function: { name, arguments: { symbol: 'AAPL' } } }] } : {}) }, metrics: { inputTokens: 1800, outputTokens: 900, totalLatencyMs: 1, tokensPerSecond: 1, estimatedContextUtilization: 2700 / 4096, success: true } });
  const requests: unknown[] = [];
  const replies = [response('get_stock_price'), response('get_company_profile'), response()];
  const chat = vi.fn(async request => { requests.push(structuredClone(request.messages)); return replies.shift()!; });
  const result = await runAgent('AAPL', { limits: readAgentLimits({}), client: { chat } });
  expect(result.terminationReason).toBe('completed'); expect(result.inputTokens).toBe(5400);
  expect(result.iterations.every(i => i.estimatedContextUtilization < 1)).toBe(true);
  expect(JSON.stringify(requests)).not.toContain('PRIVATE');
  expect(JSON.stringify(requests)).toContain('tool_calls'); expect(JSON.stringify(requests)).toContain('101.25');
});
test('genuinely oversized input is rejected at 4096 before network access', async () => {
  const chat = vi.fn();
  const result = await runAgent('x'.repeat(20000), { limits: readAgentLimits({}), client: { chat } });
  expect(result.terminationReason).toBe('context_exhausted'); expect(chat).not.toHaveBeenCalled();
});
