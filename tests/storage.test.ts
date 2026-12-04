import { expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage/store.js';
import { acquireProcessLock } from '../src/storage/process-lock.js';
test('SQLite persists sessions, watchlists and queued work across restart; cache expires', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sentinel-')); const path = join(dir, 'test.sqlite');
  let s = new Store(path);
  try { const session = s.createSession("test'); DROP TABLE sessions; --"); const r = s.enqueue('AAPL price', session.id, 'mock'); s.saveWatchlist('Core', ['AAPL', 'AAPL']); s.cachePut('key', { mock: true }, 1000); s.close(); s = new Store(path); expect(s.research(r.id)?.status).toBe('queued'); expect(s.messages(session.id)).toHaveLength(1); expect(s.watchlists()[0]!.symbols).toEqual(['AAPL']); expect(s.cacheGet('key')).toEqual({ mock: true }); expect(s.cacheGet('key', Date.now() + 2000)).toBeUndefined(); } finally { s.close(); rmSync(dir, { recursive: true }); }
});
test('recovery never silently replays interrupted inference and transactions roll back', () => { const s = new Store(); try { const r = s.enqueue('test', s.createSession('test').id, 'mock'); s.status(r.id, 'running'); s.recover(); expect(s.research(r.id)?.status).toBe('interrupted'); expect(() => s.transaction(() => { s.db.prepare('DELETE FROM research').run(); throw Error(); })).toThrow(); expect(s.research(r.id)).toBeDefined(); } finally { s.close(); } });
test('application ownership lock prevents a second host and releases on shutdown', () => { const dir = mkdtempSync(join(tmpdir(), 'sentinel-lock-')), path = join(dir, 'db.sqlite'); const release = acquireProcessLock(path); try { expect(() => acquireProcessLock(path)).toThrow('already'); release(); const next = acquireProcessLock(path); next(); } finally { release(); rmSync(dir, { recursive: true }); } });
