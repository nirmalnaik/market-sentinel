import { OllamaClient, OllamaError } from './ollama-client.js';

try {
  const response = await new OllamaClient().chat({ messages: [
    { role: 'system', content: 'Follow the user instruction exactly.' },
    { role: 'user', content: 'Reply with exactly: MARKET_SENTINEL_OK' },
  ] });
  console.log('Response:', response.message.content);
  console.log('Metrics:', JSON.stringify(response.metrics, null, 2));
  const passed = response.message.content.trim() === 'MARKET_SENTINEL_OK';
  console.log('Instruction-following evaluation:', passed ? 'PASS' : 'FAIL');
  if (!passed) process.exitCode = 1;
} catch (error) {
  if (error instanceof OllamaError) console.error(error.message, error.metrics);
  else console.error('Smoke test configuration failed. Check environment variables.');
  process.exitCode = 1;
}
