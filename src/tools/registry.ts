import { z } from 'zod';
import type { ToolDefinition } from '../llm/ollama-client.js';

export const argsSchema = z.strictObject({ symbol: z.enum(['AAPL', 'MSFT', 'NVDA']) });
const fixtures = {
  AAPL: { price: 101.25, company: 'Apple Mock Corporation', headline: 'MOCK AAPL research update' },
  MSFT: { price: 202.50, company: 'Microsoft Mock Corporation', headline: 'MOCK MSFT research update' },
  NVDA: { price: 303.75, company: 'NVIDIA Mock Corporation', headline: 'MOCK NVDA research update' },
};
type Args = z.infer<typeof argsSchema>;
export interface ToolExecution {
  name: string; arguments: Args | null; latencyMs: number;
  status: 'success' | 'unknown_tool' | 'invalid_arguments' | 'handler_error' | 'connection_error' | 'timeout' | 'invalid_result';
  result: Record<string, unknown>;
}
export class ToolRegistry {
  private readonly entries = new Map<string, { description: string; handler: (args: Args) => Record<string, unknown> }>();
  register(name: string, description: string, handler: (args: Args) => Record<string, unknown>) {
    if (this.entries.has(name)) throw new Error('Duplicate tool registration');
    this.entries.set(name, { description, handler });
  }
  definitions(): ToolDefinition[] {
    return [...this.entries].map(([name, entry]) => ({ type: 'function', function: { name, description: entry.description, parameters: z.toJSONSchema(argsSchema) } }));
  }
  execute(name: string, input: unknown): ToolExecution {
    const start = performance.now();
    const entry = this.entries.get(name);
    const parsed = argsSchema.safeParse(input);
    let status: ToolExecution['status'] = !entry ? 'unknown_tool' : !parsed.success ? 'invalid_arguments' : 'success';
    let result: Record<string, unknown> = { mock: true, error: status };
    if (entry && parsed.success) {
      try { result = { ...entry.handler(parsed.data), mock: true }; }
      catch { status = 'handler_error'; result = { mock: true, error: status }; }
    }
    return { name, arguments: entry && parsed.success ? parsed.data : null, latencyMs: performance.now() - start, status, result };
  }
}
export function createFinancialTools() {
  const registry = new ToolRegistry();
  registry.register('get_stock_price', 'Read deterministic MOCK stock price for an explicit supported symbol. Not real market data.', ({ symbol }) => ({ symbol, price: fixtures[symbol].price, currency: 'USD' }));
  registry.register('get_company_profile', 'Read a deterministic MOCK company profile for an explicit supported symbol.', ({ symbol }) => ({ symbol, company: fixtures[symbol].company }));
  registry.register('get_market_news', 'Read deterministic MOCK news for an explicit supported symbol.', ({ symbol }) => ({ symbol, headline: fixtures[symbol].headline }));
  return registry;
}
