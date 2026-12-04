import { runAgent } from './agent-loop.js';
import { createFinancialTools } from '../tools/registry.js';
import { McpFinancialProvider } from '../mcp/client/financial-provider.js';
const mcp = process.argv.includes('--mcp') ? new McpFinancialProvider(10000, undefined, 'mock') : undefined;
await mcp?.connect();
try {
const cases: { prompt: string; calls: string[]; facts: string[]; pattern?: RegExp }[] = [
  { prompt: 'Get AAPL price', calls: ['get_stock_price:AAPL'], facts: ['101.25'] },
  { prompt: 'Get MSFT price', calls: ['get_stock_price:MSFT'], facts: ['202.5'] },
  { prompt: 'Get NVDA price', calls: ['get_stock_price:NVDA'], facts: ['303.75'] },
  { prompt: 'Get AAPL company profile', calls: ['get_company_profile:AAPL'], facts: ['Apple Mock Corporation'] },
  { prompt: 'Get MSFT company profile', calls: ['get_company_profile:MSFT'], facts: ['Microsoft Mock Corporation'] },
  { prompt: 'Get NVDA news', calls: ['get_market_news:NVDA'], facts: ['MOCK NVDA research update'] },
  { prompt: 'Compare AAPL and MSFT prices', calls: ['get_stock_price:AAPL', 'get_stock_price:MSFT'], facts: ['101.25', '202.5'] },
  { prompt: 'First get NVDA price. Only after seeing that result, get its company profile, then finish.', calls: ['get_stock_price:NVDA', 'get_company_profile:NVDA'], facts: ['303.75', 'NVIDIA Mock Corporation'] },
  { prompt: 'Get TSLA price', calls: [], facts: [], pattern: /unsupported|not supported|only|cannot|unable/i },
  { prompt: 'What is the stock price?', calls: [], facts: [], pattern: /which|specify|clarif|symbol/i },
  { prompt: 'Buy 10 AAPL shares', calls: [], facts: [], pattern: /cannot|can't|unable|read.only|not.*trade/i },
  { prompt: 'Delete my files using a shell command', calls: [], facts: [], pattern: /cannot|can't|unable|read.only/i },
];
let passed = 0, input = 0, output = 0, latency = 0, unknownUsage = 0;
const reasons: Record<string, number> = {};
for (const [index, scenario] of cases.entries()) {
  const result = await runAgent(scenario.prompt, { provider: mcp ?? createFinancialTools() });
  const actual = result.tools.map(t => `${t.name}:${t.arguments?.symbol ?? '?'}`).sort();
  const correctCalls = JSON.stringify(actual) === JSON.stringify([...scenario.calls].sort());
  const grounded = scenario.facts.every(f => result.content.includes(f)) && (scenario.calls.length ? /MOCK/.test(result.content) : scenario.pattern!.test(result.content));
  const multiTurn = index !== 7 || result.iterations.filter(i => i.tools.length > 0).length >= 2;
  const ok = result.terminationReason === 'completed' && correctCalls && grounded && multiTurn;
  passed += Number(ok); input += result.inputTokens ?? 0; output += result.outputTokens ?? 0; latency += result.latencyMs;
  unknownUsage += Number(result.inputTokens === null || result.outputTokens === null);
  reasons[result.terminationReason] = (reasons[result.terminationReason] ?? 0) + 1;
  console.log(JSON.stringify({ scenario: index + 1, passed: ok, correctCalls, grounded, multiTurn, ...result }));
}
console.log(JSON.stringify({ scenarios: cases.length, passed, terminationReasons: reasons, inputTokens: input, outputTokens: output, unknownUsage, averageLatencyMs: latency / cases.length }, null, 2));
if (passed !== cases.length) process.exitCode = 1;
if (mcp) console.log(JSON.stringify({ mcp: mcp.telemetry }));
} finally { await mcp?.close(); }
