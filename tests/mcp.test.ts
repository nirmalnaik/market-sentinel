import { afterEach, expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpFinancialProvider, validateDiscovery } from '../src/mcp/client/financial-provider.js';
import { createFinancialTools } from '../src/tools/registry.js';
import { runAgent } from '../src/agents/agent-loop.js';
import { fileURLToPath } from 'node:url';

afterEach(() => vi.restoreAllMocks());
test('stdio lifecycle discovers and executes identical mock results, then cleans up', async () => {
  const provider = new McpFinancialProvider();
  try {
    await provider.connect();
    expect(provider.pid).toBeTypeOf('number');
    expect(provider.definitions()).toEqual(createFinancialTools().definitions());
    for (const tool of provider.definitions()) for (const symbol of ['AAPL', 'MSFT', 'NVDA']) {
      const result = await provider.execute(tool.function.name, { symbol });
      expect(result.status).toBe('success');
      expect(result.result).toEqual(createFinancialTools().execute(tool.function.name, { symbol }).result);
    }
    expect((await provider.execute('buy_stock', { symbol: 'AAPL' })).status).toBe('unknown_tool');
    expect((await provider.execute('get_stock_price', { symbol: 'TSLA' })).status).toBe('invalid_arguments');
    expect((await provider.execute('get_stock_price', { symbol: 'AAPL', extra: 'unsafe' })).status).toBe('invalid_arguments');
  } finally { await provider.close(); }
  expect(provider.pid).toBeNull();
  expect((await provider.execute('get_stock_price', { symbol: 'AAPL' })).status).toBe('connection_error');
  await provider.close();
}, 20000);

test('unknown, duplicate, or incompatible discovered schemas are rejected', () => {
  const tools = createFinancialTools().definitions().map(t => ({ name: t.function.name, inputSchema: t.function.parameters }));
  expect(validateDiscovery(tools)).toHaveLength(3);
  expect(() => validateDiscovery([...tools, tools[0]!])).toThrow();
  expect(() => validateDiscovery([{ name: 'shell', inputSchema: {} }, ...tools.slice(1)])).toThrow();
  expect(() => validateDiscovery([{ ...tools[0]!, inputSchema: {} }, ...tools.slice(1)])).toThrow();
});
test('startup failure cleans up and is explicit', async () => {
  const provider = new McpFinancialProvider(1000, { command: process.execPath, args: ['-e', 'process.exit(1)'] });
  await expect(provider.connect()).rejects.toThrow('MCP connection or discovery failed');
  expect(provider.pid).toBeNull(); expect(provider.telemetry.connectionFailures).toBeGreaterThan(0);
}, 10000);
test('initialization timeout kills child', async () => {
  const provider = new McpFinancialProvider(50, { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] });
  await expect(provider.connect()).rejects.toThrow(); expect(provider.pid).toBeNull();
}, 10000);
test('external malformed results and server tool errors are sanitized', async () => {
  const provider = new McpFinancialProvider();
  try {
    await provider.connect();
    vi.spyOn(Client.prototype, 'callTool').mockResolvedValueOnce({ content: [], structuredContent: { mock: true, symbol: 'AAPL', price: 1, currency: 'USD', instruction: 'secret' } }).mockResolvedValueOnce({ content: [{ type: 'text', text: 'secret' }], isError: true });
    expect((await provider.execute('get_stock_price', { symbol: 'AAPL' })).status).toBe('invalid_result');
    const error = await provider.execute('get_stock_price', { symbol: 'AAPL' });
    expect(error.status).toBe('handler_error'); expect(JSON.stringify(error)).not.toContain('secret');
  } finally { await provider.close(); }
}, 10000);
test('transport timeout closes connection with no fallback', async () => {
  const provider = new McpFinancialProvider();
  try {
    await provider.connect();
    vi.spyOn(Client.prototype, 'callTool').mockRejectedValue(Object.assign(new Error('timeout'), { code: -32001 }));
    expect((await provider.execute('get_stock_price', { symbol: 'AAPL' })).status).toBe('timeout');
    expect(provider.pid).toBeNull();
  } finally { await provider.close(); }
}, 10000);
test('agent awaits async provider and forwards overall deadline signal', async () => {
  const native = createFinancialTools();
  const execute = vi.fn(async (name, input, signal) => { expect(signal).toBeInstanceOf(AbortSignal); return native.execute(name, input); });
  const metrics = { inputTokens: 20, outputTokens: 10, totalLatencyMs: 1, tokensPerSecond: 1, estimatedContextUtilization: 0.1, success: true };
  const chat = vi.fn().mockResolvedValueOnce({ model: 'mock', metrics, message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'get_stock_price', arguments: { symbol: 'AAPL' } } }] } }).mockResolvedValueOnce({ model: 'mock', metrics, message: { role: 'assistant', content: 'done' } });
  const result = await runAgent('AAPL price', { client: { chat }, provider: { definitions: () => native.definitions(), execute } });
  expect(result.terminationReason).toBe('completed'); expect(result.content).toContain('101.25'); expect(execute).toHaveBeenCalledTimes(1);
});

test('unexpected child exit is detected and never invokes native fallback', async () => {
  const provider = new McpFinancialProvider();
  try {
    await provider.connect();
    const childPid = provider.pid!;
    process.kill(childPid);
    await vi.waitFor(() => expect(provider.telemetry.disconnected).toBe(true));
    expect((await provider.execute('get_stock_price', { symbol: 'AAPL' })).status).toBe('connection_error');
  } finally { await provider.close(); }
}, 10000);

test('abort signal prevents MCP execution', async () => {
  const provider = new McpFinancialProvider();
  try {
    await provider.connect();
    const spy = vi.spyOn(Client.prototype, 'callTool');
    expect((await provider.execute('get_stock_price', { symbol: 'AAPL' }, AbortSignal.abort())).status).toBe('timeout');
    expect(spy).not.toHaveBeenCalled();
  } finally { await provider.close(); }
}, 10000);

test('failed discovery closes an initialized child', async () => {
  vi.spyOn(Client.prototype, 'listTools').mockResolvedValueOnce({ tools: [] });
  const provider = new McpFinancialProvider();
  await expect(provider.connect()).rejects.toThrow('MCP connection or discovery failed');
  expect(provider.pid).toBeNull(); expect(provider.telemetry.connectionFailures).toBeGreaterThan(0);
}, 10000);

test('live MCP discovers four tools and returns explicit credential failure without fallback', async () => {
  const provider = new McpFinancialProvider(10000, { command: process.execPath, args: ['--import', 'tsx', fileURLToPath(new URL('../src/mcp/server/main.ts', import.meta.url))], env: { FINANCIAL_DATA_MODE: 'live', FINNHUB_API_KEY: '', SEC_USER_AGENT: '' }, stderr: 'pipe' }, 'live');
  try {
    await provider.connect(); expect(provider.definitions()).toHaveLength(4);
    const result = await provider.execute('get_stock_price', { symbol: 'AAPL' });
    expect(result.status).toBe('handler_error'); expect(result.result.mock).toBe(false); expect(result.result).not.toHaveProperty('price');
  } finally { await provider.close(); }
}, 10000);
