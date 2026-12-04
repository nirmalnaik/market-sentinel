// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App, Evidence } from './App';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
test('dashboard displays real empty states, mock label and submits research', async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => Response.json(url.endsWith('health') ? { mode: 'mock', ollama: 'unavailable', model: 'qwen3:4b', queued: 0 } : init?.method === 'POST' ? { id: 'request', sessionId: 'session' } : [])); vi.stubGlobal('fetch', fetcher);
  render(<App />); await screen.findByText('No research yet. Start with a question about AAPL, MSFT or NVDA.');
  expect(screen.getByText('MOCK DATA')).toBeDefined(); fireEvent.click(screen.getByRole('button', { name: /AI Research/ }));
  fireEvent.change(screen.getByLabelText('Research question'), { target: { value: 'AAPL price' } }); fireEvent.click(screen.getByRole('button', { name: 'Run research →' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.body === JSON.stringify({ prompt: 'AAPL price' }))).toBe(true));
});
test('disconnected state is explicit', async () => { vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline'))); render(<App />); expect((await screen.findByRole('alert')).textContent).toContain('Offline'); });
test('external evidence remains escaped text and only HTTPS becomes a link', () => { const { container } = render(<Evidence data={{ headline: '<script>bad()</script>', url: 'javascript:bad()', source: 'https://www.sec.gov/' }} />); expect(container.querySelector('script')).toBeNull(); expect(container.querySelectorAll('a')).toHaveLength(1); });
test('monitoring editor saves changed thresholds without resuming a paused job', async () => {
  const job = { id: 'job', watchlistId: 'watch', intervalMs: 60000, direction: 'above', threshold: 100, paused: true, nextRun: 0, status: 'paused' };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => Response.json(init?.method === 'PUT' ? { id: 'job' } : url.endsWith('health') ? { mode: 'mock', queued: 0 } : url.endsWith('jobs') ? [job] : url.endsWith('watchlists') ? [{ id: 'watch', name: 'Core', symbols: ['AAPL'] }] : []));
  vi.stubGlobal('fetch', fetcher); render(<App />); await screen.findByText('MOCK DATA');
  fireEvent.click(screen.getByRole('button', { name: /Monitoring/ })); fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText('Threshold (quote currency)'), { target: { value: '200' } }); fireEvent.click(screen.getByRole('button', { name: 'Save job' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([url, init]) => url.endsWith('jobs/job') && init?.method === 'PUT' && JSON.parse(String(init.body)).threshold === 200 && JSON.parse(String(init.body)).paused === true)).toBe(true));
});
