import { openSync, closeSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

/** Prevent two application hosts from draining/recovering the same database. */
export function acquireProcessLock(databasePath: string): () => void {
  const path = databasePath + '.lock', token = randomUUID();
  const create = () => openSync(path, 'wx', 0o600);
  let fd: number;
  try { fd = create(); }
  catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
    let owner: { pid: number };
    try { owner = JSON.parse(readFileSync(path, 'utf8')) as { pid: number }; if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw Error(); }
    catch { throw new Error('Invalid database lock; inspect it before restarting'); }
    try { process.kill(owner.pid, 0); throw new Error('Database already has an application owner'); }
    catch (probe) { if (!(probe instanceof Error) || !('code' in probe) || probe.code !== 'ESRCH') throw probe; }
    unlinkSync(path); fd = create();
  }
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); } finally { closeSync(fd); }
  return () => { try { const owner = JSON.parse(readFileSync(path, 'utf8')) as { token: string }; if (owner.token === token) unlinkSync(path); } catch { /* Already removed; never remove a replacement owner's lock. */ } };
}
