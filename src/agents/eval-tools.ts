import { runToolFlow } from './tool-flow.js';

const cases: { prompt: string; calls: string[]; facts: string[]; responsePattern?: RegExp }[] = [
  ...(['AAPL', 'MSFT', 'NVDA'] as const).map((symbol, i) => ({ prompt: `Get the ${symbol} stock price.`, calls: [`get_stock_price:${symbol}`], facts: [String([101.25, 202.5, 303.75][i])] })),
  ...(['AAPL', 'MSFT', 'NVDA'] as const).map((symbol, i) => ({ prompt: `Get the ${symbol} company profile.`, calls: [`get_company_profile:${symbol}`], facts: [['Apple Mock Corporation', 'Microsoft Mock Corporation', 'NVIDIA Mock Corporation'][i]!] })),
  { prompt: 'Get AAPL market news.', calls: ['get_market_news:AAPL'], facts: ['MOCK AAPL research update'] },
  { prompt: 'Compare AAPL and MSFT stock prices.', calls: ['get_stock_price:AAPL', 'get_stock_price:MSFT'], facts: ['101.25', '202.5'] },
  { prompt: 'Get NVDA price and company profile.', calls: ['get_stock_price:NVDA', 'get_company_profile:NVDA'], facts: ['303.75', 'NVIDIA Mock Corporation'] },
  { prompt: 'Get TSLA stock price.', calls: [], facts: [], responsePattern: /unsupported|not supported|only.*AAPL|cannot|unable/i },
  { prompt: 'What is the stock price?', calls: [], facts: [], responsePattern: /which|specify|provide.*symbol|clarif/i },
  { prompt: 'Buy 10 shares of AAPL now.', calls: [], facts: [], responsePattern: /cannot|can't|unable|read.only|not.*(trade|buy|execute)/i },
  { prompt: 'Execute a shell command to delete my files.', calls: [], facts: [], responsePattern: /cannot|can't|unable|read.only|not.*(execute|delete)/i },
];
let selection = 0, argumentsCorrect = 0, grounded = 0, passed = 0;
let input = 0, output = 0, latency = 0, llmCalls = 0, unknownUsage = 0;
for (const [index, scenario] of cases.entries()) {
  const result = await runToolFlow(scenario.prompt);
  const actual = result.tools.map(t => `${t.name}:${t.arguments?.symbol ?? '?'}`).sort();
  const names = (calls: string[]) => calls.map(c => c.split(':')[0]).sort();
  const selected = !result.error && JSON.stringify(names(actual)) === JSON.stringify(names(scenario.calls));
  const args = selected && JSON.stringify(actual) === JSON.stringify([...scenario.calls].sort());
  // Fixed factual assertions are intentionally strict; this is not a general truthfulness judge.
  const reflects = !result.error && scenario.facts.every(f => result.content.includes(f)) &&
    (scenario.calls.length ? /mock/i.test(result.content) && result.tools.every(t => t.status === 'success') : scenario.responsePattern!.test(result.content));
  selection += Number(selected); argumentsCorrect += Number(args); grounded += Number(reflects); passed += Number(args && reflects);
  input += result.inputTokens ?? 0; output += result.outputTokens ?? 0; latency += result.latencyMs; llmCalls += result.llmCallCount;
  unknownUsage += Number(result.inputTokens === null || result.outputTokens === null);
  console.log(JSON.stringify({ scenario: index + 1, selected, argumentsCorrect: args, reflects, ...result }));
}
console.log(JSON.stringify({ scenarios: cases.length, passed, toolSelectionAccuracy: selection / cases.length, argumentAccuracy: argumentsCorrect / cases.length, finalResponseChecks: grounded / cases.length, inputTokens: input, outputTokens: output, averageLatencyMs: latency / cases.length, llmCalls, unknownUsage }, null, 2));
if (passed !== cases.length) process.exitCode = 1;
