import { expect, test } from 'vitest';

test('loads the TypeScript entry point and exposes native Node APIs', async () => {
  await expect(import('../src/index.js')).resolves.toBeDefined();
  expect(typeof globalThis.fetch).toBe('function');
  expect(typeof process.loadEnvFile).toBe('function');
});
