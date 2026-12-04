import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Store } from '../storage/store.js';
import { financialMode, createDataProvider } from '../services/financial-data.js';
import { PersistentProvider } from '../services/persistent-provider.js';
import { McpFinancialProvider } from '../mcp/client/financial-provider.js';
import { Runtime } from './runtime.js';
import { Scheduler } from '../scheduler/scheduler.js';
import { createApi } from './api.js';
import { acquireProcessLock } from '../storage/process-lock.js';

const mode = financialMode();
const transport = process.env.TOOL_PROVIDER ?? 'mcp';
if (!['native', 'mcp'].includes(transport)) throw new Error('Invalid TOOL_PROVIDER');
const port = Number(process.env.PORT ?? 3000); if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const path = resolve(process.env.DATABASE_PATH ?? 'data/market-sentinel.sqlite'); mkdirSync(dirname(path), { recursive: true });
const releaseLock = acquireProcessLock(path);
let store: Store;
try { store = new Store(path); } catch { releaseLock(); throw new Error('Database initialization failed'); }
const mcp = transport === 'mcp' ? new McpFinancialProvider(10000, undefined, mode) : undefined;
try { await mcp?.connect(); } catch { store.close(); releaseLock(); throw new Error('MCP startup failed'); }
const provider = new PersistentProvider(mcp ?? createDataProvider(mode), store, mode);
const runtime = new Runtime(store, provider, mode), scheduler = new Scheduler(runtime);
const server = createApi(runtime, { staticDir: resolve('web/dist'), ...(process.env.WEB_ORIGIN ? { origin: process.env.WEB_ORIGIN } : {}) });
server.listen(port, '127.0.0.1', () => { scheduler.start(); console.log(`Market Sentinel: http://127.0.0.1:${port} (${mode}, ${transport})`); });
let closing = false;
async function close() { if (closing) return; closing = true; server.close(); try { await scheduler.close(); await runtime.close(); await mcp?.close(); } finally { store.close(); releaseLock(); } }
server.on('error', () => { console.error('HTTP server failed to start'); process.exitCode = 1; void close(); });
process.on('SIGINT', () => { void close(); }); process.on('SIGTERM', () => { void close(); });
