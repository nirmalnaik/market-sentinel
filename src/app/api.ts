import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Runtime } from './runtime.js';
import { readOllamaConfig } from '../llm/ollama-client.js';

const watchSchema = z.strictObject({ name: z.string().trim().min(1).max(80), symbols: z.array(z.enum(['AAPL', 'MSFT', 'NVDA'])).max(3) });
const jobSchema = z.strictObject({ watchlistId: z.string().uuid(), intervalMs: z.number().int().min(60000).max(86400000), direction: z.enum(['above', 'below']), threshold: z.number().positive(), paused: z.boolean() });
async function body(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new ApiError(415, 'JSON_REQUIRED');
  let text = ''; for await (const chunk of req) { text += String(chunk); if (Buffer.byteLength(text) > 16384) throw new ApiError(413, 'BODY_TOO_LARGE'); }
  try { return JSON.parse(text); } catch { throw new ApiError(400, 'INVALID_JSON'); }
}
class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export function createApi(runtime: Runtime, options: { origin?: string; staticDir?: string } = {}) {
  const store = runtime.store;
  return createServer(async (req, res) => {
    const send = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
    try {
      const host = req.headers.host ?? '';
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) throw new ApiError(403, 'HOST_DENIED');
      const origin = req.headers.origin;
      if (origin && origin !== `http://${host}` && origin !== options.origin) throw new ApiError(403, 'ORIGIN_DENIED');
      if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); res.end(); return; }
      const path = new URL(req.url ?? '/', 'http://localhost').pathname, method = req.method;
      const parts = path.split('/').filter(Boolean), id = parts[2];
      if (path === '/api/health' && method === 'GET') {
        const config = readOllamaConfig(); let ollama = 'unavailable';
        try { const response = await fetch(new URL('/api/tags', config.baseUrl), { signal: AbortSignal.timeout(1500) }); const data = await response.json() as { models?: { name: string }[] }; ollama = response.ok && data.models?.some(m => m.name === config.model) ? 'available' : 'model_unavailable'; } catch { /* availability is not a fatal application error */ }
        send(200, { status: 'ok', mode: runtime.mode, ollama, model: config.model, queued: store.pendingCount(), finnhub: process.env.FINNHUB_API_KEY ? 'configured_unverified' : 'not_configured', sec: process.env.SEC_USER_AGENT ? 'configured_unverified' : 'not_configured' }); return;
      }
      if (parts[0] === 'api') {
        switch (parts[1]) {
          case 'research':
            if (method === 'GET') { const result = id ? store.research(id) : store.researches(); if (!result) throw new ApiError(404, 'NOT_FOUND'); send(200, result); return; }
            if (method === 'POST' && !id) { const input = z.strictObject({ prompt: z.string().trim().min(1).max(2000), sessionId: z.string().uuid().optional() }).parse(await body(req)); const result = runtime.submit(input.prompt, input.sessionId); send(202, result); void runtime.kick(); return; } break;
          case 'sessions':
            if (method === 'GET') { if (id && !store.session(id)) throw new ApiError(404, 'NOT_FOUND'); send(200, id ? { ...store.session(id), messages: store.messages(id) } : store.sessions()); return; }
            if (method === 'POST' && !id) { const input = z.strictObject({ title: z.string().trim().min(1).max(80) }).parse(await body(req)); send(201, store.createSession(input.title)); return; } break;
          case 'watchlists':
            if (method === 'GET') { send(200, store.watchlists()); return; }
            if ((method === 'POST' && !id) || (method === 'PUT' && id)) { if (id && !store.watchlists().some(w => w.id === id)) throw new ApiError(404, 'NOT_FOUND'); const w = watchSchema.parse(await body(req)); send(id ? 200 : 201, { id: store.saveWatchlist(w.name, w.symbols, id) }); return; }
            if (method === 'DELETE' && id) { if (!store.deleteWatchlist(id)) throw new ApiError(404, 'NOT_FOUND'); send(200, { deleted: true }); return; } break;
          case 'jobs':
            if (method === 'GET') { send(200, store.jobs()); return; }
            if ((method === 'POST' && !id) || (method === 'PUT' && id)) { const input = jobSchema.parse(await body(req)); const previous = store.jobs().find(j => j.id === id); if (!store.watchlists().some(w => w.id === input.watchlistId) || (id && !previous)) throw new ApiError(404, 'NOT_FOUND'); const jobId = id ?? randomUUID(); store.transaction(() => { store.saveJob({ ...input, id: jobId, nextRun: Date.now(), status: input.paused ? 'paused' : 'ready' }); if (previous && (previous.watchlistId !== input.watchlistId || previous.threshold !== input.threshold || previous.direction !== input.direction)) store.db.prepare('DELETE FROM conditions WHERE jobId=?').run(jobId); }); send(id ? 200 : 201, { id: jobId }); return; }
            if (method === 'DELETE' && id) { if (!store.deleteJob(id)) throw new ApiError(404, 'NOT_FOUND'); send(200, { deleted: true }); return; } break;
          case 'job-runs': if (method === 'GET') { send(200, store.jobRuns()); return; } break;
          case 'alerts': if (method === 'GET') { send(200, store.alerts()); return; } break;
          case 'executions': if (method === 'GET' && id) { const result = store.execution(id); if (!result) throw new ApiError(404, 'NOT_FOUND'); send(200, result); return; } break;
          case 'quotes': if (method === 'GET' && id && ['AAPL', 'MSFT', 'NVDA'].includes(id)) { const result = await runtime.provider.execute('get_stock_price', { symbol: id }, AbortSignal.timeout(15000)); send(result.status === 'success' ? 200 : 502, result); return; } break;
        }
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (method !== 'GET' || !options.staticDir) throw new ApiError(404, 'NOT_FOUND');
      const root = resolve(options.staticDir), file = resolve(root, path === '/' ? 'index.html' : '.' + decodeURIComponent(path));
      if (!file.startsWith(root + sep)) throw new ApiError(403, 'PATH_DENIED');
      const content = await readFile(file).catch(() => { throw new ApiError(404, 'NOT_FOUND'); });
      res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' } as Record<string, string>)[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" }); res.end(content);
    } catch (error) {
      const code = error instanceof ApiError ? error.status : error instanceof z.ZodError ? 400 : error instanceof Error && error.message === 'QUEUE_FULL' ? 429 : error instanceof Error && error.message === 'NOT_FOUND' ? 404 : 500;
      send(code, { error: { code: error instanceof ApiError ? error.message : code === 400 ? 'VALIDATION_ERROR' : code === 429 ? 'QUEUE_FULL' : code === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
    }
  });
}
