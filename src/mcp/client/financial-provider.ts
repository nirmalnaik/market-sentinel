import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { StdioServerParameters } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ToolDefinition } from '../../llm/ollama-client.js';
import { argsSchema, createFinancialTools } from '../../tools/registry.js';
import type { ToolExecution } from '../../tools/registry.js';
import type { ToolProvider } from '../../tools/provider.js';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).filter(([k]) => k !== '$schema').sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  return JSON.stringify(value) ?? '';
}
export function validateDiscovery(tools: { name: string; inputSchema: unknown }[]): ToolDefinition[] {
  const trusted = createFinancialTools().definitions();
  if (tools.length !== trusted.length || new Set(tools.map(t => t.name)).size !== tools.length) throw new Error('Invalid MCP discovery');
  for (const remote of tools) {
    const local = trusted.find(t => t.function.name === remote.name);
    if (!local || canonical(local.function.parameters) !== canonical(remote.inputSchema)) throw new Error('Untrusted MCP tool definition');
  }
  // Retain trusted descriptions: discovery text cannot inject model instructions.
  return trusted;
}
const base = { mock: z.literal(true), symbol: argsSchema.shape.symbol };
const resultSchemas = new Map<string, z.ZodType<Record<string, unknown>>>([
  ['get_stock_price', z.strictObject({ ...base, price: z.number().finite().nonnegative(), currency: z.literal('USD') })],
  ['get_company_profile', z.strictObject({ ...base, company: z.string().max(200) })],
  ['get_market_news', z.strictObject({ ...base, headline: z.string().max(500) })],
]);

export class McpFinancialProvider implements ToolProvider {
  private client = new Client({ name: 'market-sentinel-host', version: '1.0.0' });
  private transport: StdioClientTransport;
  private tools: ToolDefinition[] = [];
  private connected = false;
  readonly telemetry = { startupLatencyMs: 0, discoveryLatencyMs: 0, connectionFailures: 0, disconnected: false };

  constructor(private readonly timeoutMs = 10000, server?: StdioServerParameters) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Invalid MCP timeout');
    const source = import.meta.url.endsWith('.ts');
    this.transport = new StdioClientTransport(server ?? { command: process.execPath, args: [...(source ? ['--import', 'tsx'] : []), fileURLToPath(new URL(source ? '../server/main.ts' : '../server/main.js', import.meta.url))], stderr: 'pipe', maxBufferSize: 1048576 });
    this.transport.stderr?.on('data', () => { /* Drain diagnostics without logging untrusted text. */ });
    this.client.onclose = () => { this.connected = false; this.telemetry.disconnected = true; };
    this.client.onerror = () => { this.telemetry.connectionFailures++; };
  }
  get pid() { return this.transport.pid; }
  async connect() {
    const start = performance.now();
    try {
      await this.client.connect(this.transport, { timeout: this.timeoutMs });
      const discoveryStart = performance.now();
      const result = await this.client.listTools({}, { timeout: this.timeoutMs });
      if (result.nextCursor) throw new Error('Unexpected paginated discovery');
      this.tools = validateDiscovery(result.tools);
      this.telemetry.discoveryLatencyMs = performance.now() - discoveryStart;
      this.connected = true;
    } catch {
      this.telemetry.connectionFailures++;
      await this.close();
      throw new Error('MCP connection or discovery failed');
    } finally { this.telemetry.startupLatencyMs = performance.now() - start; }
  }
  definitions() { if (!this.connected) throw new Error('MCP provider is disconnected'); return structuredClone(this.tools); }
  async execute(name: string, input: unknown, signal?: AbortSignal): Promise<ToolExecution> {
    const start = performance.now();
    const allowed = this.tools.some(t => t.function.name === name);
    const args = argsSchema.safeParse(input);
    const outcome = (status: ToolExecution['status'], result: Record<string, unknown> = { mock: true, error: status }): ToolExecution => ({ name, arguments: allowed && args.success ? args.data : null, status, result, latencyMs: performance.now() - start });
    if (!allowed) return outcome('unknown_tool');
    if (!args.success) return outcome('invalid_arguments');
    if (!this.connected) return outcome('connection_error');
    if (signal?.aborted) return outcome('timeout');
    try {
      const response = await this.client.callTool({ name, arguments: args.data }, undefined, { timeout: this.timeoutMs, ...(signal ? { signal } : {}) });
      if (response.isError) return outcome('handler_error');
      const parsed = resultSchemas.get(name)!.safeParse(response.structuredContent);
      if (!parsed.success || parsed.data.symbol !== args.data.symbol) return outcome('invalid_result');
      return outcome('success', parsed.data);
    } catch (error) {
      const timeout = signal?.aborted || (error instanceof Error && 'code' in error && error.code === -32001);
      this.telemetry.connectionFailures++;
      await this.close();
      return outcome(timeout ? 'timeout' : 'connection_error');
    }
  }
  async close() { this.connected = false; try { await this.client.close(); } finally { await this.transport.close(); } }
}
