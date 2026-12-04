import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { runAgent } from '../agents/agent-loop.js';

export type AgentResult = Awaited<ReturnType<typeof runAgent>>;
export interface Research { id: string; sessionId: string; prompt: string; mode: string; status: string; createdAt: number; result: AgentResult | null }
export interface Job { id: string; watchlistId: string; intervalMs: number; direction: 'above' | 'below'; threshold: number; paused: boolean; nextRun: number; status: string }
export class Store {
  readonly db: DatabaseSync;
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
    if (version > 1) throw new Error('Unsupported database version');
    if (version < 1) this.db.exec(`BEGIN;
      CREATE TABLE sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE TABLE research(id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id), prompt TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, createdAt INTEGER NOT NULL, result TEXT);
      CREATE INDEX research_status ON research(status,createdAt);
      CREATE INDEX research_session ON research(sessionId,createdAt);
      CREATE TABLE messages(id INTEGER PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id), role TEXT NOT NULL, content TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE INDEX messages_session ON messages(sessionId,id);
      CREATE TABLE executions(id TEXT PRIMARY KEY, researchId TEXT NOT NULL REFERENCES research(id), reason TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE tool_traces(id INTEGER PRIMARY KEY, executionId TEXT NOT NULL REFERENCES executions(id), data TEXT NOT NULL);
      CREATE INDEX traces_execution ON tool_traces(executionId);
      CREATE TABLE watchlists(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE symbols(watchlistId TEXT NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE, symbol TEXT NOT NULL, PRIMARY KEY(watchlistId,symbol));
      CREATE TABLE jobs(id TEXT PRIMARY KEY, watchlistId TEXT NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE, intervalMs INTEGER NOT NULL, direction TEXT NOT NULL, threshold REAL NOT NULL, paused INTEGER NOT NULL, nextRun INTEGER NOT NULL, status TEXT NOT NULL);
      CREATE INDEX jobs_due ON jobs(paused,nextRun);
      CREATE TABLE job_runs(id TEXT PRIMARY KEY, jobId TEXT NOT NULL, startedAt INTEGER NOT NULL, status TEXT NOT NULL, evidence TEXT NOT NULL);
      CREATE TABLE conditions(jobId TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, symbol TEXT NOT NULL, matched INTEGER NOT NULL, PRIMARY KEY(jobId,symbol));
      CREATE TABLE alerts(id TEXT PRIMARY KEY, jobId TEXT NOT NULL, symbol TEXT NOT NULL, createdAt INTEGER NOT NULL, evidence TEXT NOT NULL, researchId TEXT REFERENCES research(id));
      CREATE TABLE cache(key TEXT PRIMARY KEY, expires INTEGER NOT NULL, value TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
  }
  transaction<T>(fn: () => T): T { if (this.db.isTransaction) return fn(); this.db.exec('BEGIN IMMEDIATE'); try { const value = fn(); this.db.exec('COMMIT'); return value; } catch (e) { this.db.exec('ROLLBACK'); throw e; } }
  close() { this.db.close(); }
  recover() { this.db.exec("UPDATE research SET status='interrupted' WHERE status='running'; UPDATE jobs SET status='interrupted' WHERE status='running'; UPDATE job_runs SET status='interrupted' WHERE status='running'"); }
  sessions() { return this.db.prepare('SELECT * FROM sessions ORDER BY createdAt DESC LIMIT 100').all(); }
  session(id: string) { return this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id); }
  createSession(title: string) { const id = randomUUID(); this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(id, title, Date.now()); return { id, title }; }
  messages(id: string) { return this.db.prepare('SELECT role,content,createdAt FROM (SELECT * FROM messages WHERE sessionId=? ORDER BY id DESC LIMIT 50) ORDER BY id').all(id); }
  enqueue(prompt: string, sessionId: string, mode: string) {
    const id = randomUUID();
    this.transaction(() => { this.db.prepare('INSERT INTO research VALUES(?,?,?,?,?,?,NULL)').run(id, sessionId, prompt, mode, 'queued', Date.now()); this.db.prepare('INSERT INTO messages(sessionId,role,content,createdAt) VALUES(?,?,?,?)').run(sessionId, 'user', prompt, Date.now()); });
    return this.research(id)!;
  }
  research(id: string): Research | undefined { const row = this.db.prepare('SELECT * FROM research WHERE id=?').get(id); return row ? { ...row, result: row.result ? JSON.parse(String(row.result)) : null } as unknown as Research : undefined; }
  researches(): Research[] { return this.db.prepare('SELECT id FROM research ORDER BY createdAt DESC LIMIT 100').all().map(r => this.research(String(r.id))!); }
  queued() { return this.db.prepare("SELECT id FROM research WHERE status='queued' ORDER BY createdAt LIMIT 1").get()?.id as string | undefined; }
  pendingCount() { return Number(this.db.prepare("SELECT count(*) n FROM research WHERE status IN ('queued','running')").get()!.n); }
  status(id: string, status: string) { this.db.prepare('UPDATE research SET status=? WHERE id=?').run(status, id); }
  finish(id: string, result: AgentResult) {
    this.transaction(() => {
      const request = this.research(id)!;
      this.db.prepare('UPDATE research SET status=?,result=? WHERE id=?').run(result.terminationReason === 'completed' ? 'completed' : 'stopped', JSON.stringify(result), id);
      this.db.prepare('INSERT INTO executions VALUES(?,?,?,?)').run(result.executionId, id, result.terminationReason, JSON.stringify(result));
      for (const tool of result.tools) this.db.prepare('INSERT INTO tool_traces(executionId,data) VALUES(?,?)').run(result.executionId, JSON.stringify(tool));
      this.db.prepare('INSERT INTO messages(sessionId,role,content,createdAt) VALUES(?,?,?,?)').run(request.sessionId, 'assistant', result.content || `Stopped: ${result.terminationReason}`, Date.now());
    });
  }
  execution(id: string) { const r = this.db.prepare('SELECT data FROM executions WHERE id=?').get(id); return r ? JSON.parse(String(r.data)) as AgentResult : undefined; }
  watchlists() { return this.db.prepare('SELECT * FROM watchlists').all().map(r => ({ id: String(r.id), name: String(r.name), symbols: this.db.prepare('SELECT symbol FROM symbols WHERE watchlistId=? ORDER BY symbol').all(String(r.id)).map(s => String(s.symbol)) })); }
  saveWatchlist(name: string, symbols: string[], id: string = randomUUID()) { this.transaction(() => { this.db.prepare('INSERT INTO watchlists VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').run(id, name); this.db.prepare('DELETE FROM symbols WHERE watchlistId=?').run(id); for (const s of new Set(symbols)) this.db.prepare('INSERT INTO symbols VALUES(?,?)').run(id, s); }); return id; }
  deleteWatchlist(id: string) { return this.db.prepare('DELETE FROM watchlists WHERE id=?').run(id).changes; }
  jobs(): Job[] { return this.db.prepare('SELECT * FROM jobs ORDER BY nextRun').all().map(r => ({ ...r, paused: Boolean(r.paused) }) as unknown as Job); }
  saveJob(job: Job) { this.db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET watchlistId=excluded.watchlistId,intervalMs=excluded.intervalMs,direction=excluded.direction,threshold=excluded.threshold,paused=excluded.paused,nextRun=excluded.nextRun,status=excluded.status').run(job.id, job.watchlistId, job.intervalMs, job.direction, job.threshold, Number(job.paused), job.nextRun, job.status); }
  deleteJob(id: string) { return this.db.prepare('DELETE FROM jobs WHERE id=?').run(id).changes; }
  beginJob(id: string) { const runId = randomUUID(); this.db.prepare('INSERT INTO job_runs VALUES(?,?,?,?,?)').run(runId, id, Date.now(), 'running', '[]'); return runId; }
  finishJob(id: string, status: string, evidence: unknown) { this.db.prepare('UPDATE job_runs SET status=?,evidence=? WHERE id=?').run(status, JSON.stringify(evidence), id); }
  jobRuns() { return this.db.prepare('SELECT * FROM job_runs ORDER BY startedAt DESC LIMIT 100').all().map(r => ({ ...r, evidence: JSON.parse(String(r.evidence)) })); }
  matched(jobId: string, symbol: string) { return Boolean(this.db.prepare('SELECT matched FROM conditions WHERE jobId=? AND symbol=?').get(jobId, symbol)?.matched); }
  setMatched(jobId: string, symbol: string, matched: boolean) { this.db.prepare('INSERT INTO conditions VALUES(?,?,?) ON CONFLICT(jobId,symbol) DO UPDATE SET matched=excluded.matched').run(jobId, symbol, Number(matched)); }
  alert(jobId: string, symbol: string, evidence: unknown, researchId: string) { this.db.prepare('INSERT INTO alerts VALUES(?,?,?,?,?,?)').run(randomUUID(), jobId, symbol, Date.now(), JSON.stringify(evidence), researchId); }
  alerts() { return this.db.prepare('SELECT * FROM alerts ORDER BY createdAt DESC LIMIT 100').all().map(r => ({ ...r, researchId: String(r.researchId), evidence: JSON.parse(String(r.evidence)) })); }
  cacheGet(key: string, now = Date.now()): unknown { const r = this.db.prepare('SELECT value FROM cache WHERE key=? AND expires>?').get(key, now); return r ? JSON.parse(String(r.value)) : undefined; }
  cachePut(key: string, value: unknown, ttl: number) { this.db.prepare('DELETE FROM cache WHERE expires<=?').run(Date.now()); this.db.prepare('INSERT INTO cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET expires=excluded.expires,value=excluded.value').run(key, Date.now() + ttl, JSON.stringify(value)); }
}
