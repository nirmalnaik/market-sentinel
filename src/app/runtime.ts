import { runAgent } from '../agents/agent-loop.js';
import { Store } from '../storage/store.js';
import type { AgentResult } from '../storage/store.js';
import type { ToolProvider } from '../tools/provider.js';

export class Runtime {
  private active: Promise<void> | undefined;
  private stopping = false;
  constructor(readonly store: Store, readonly provider: ToolProvider, readonly mode: 'mock' | 'live', private runner: (prompt: string) => Promise<AgentResult> = prompt => runAgent(prompt, { provider })) { store.recover(); }
  submit(prompt: string, sessionId?: string) {
    if (this.stopping || this.store.pendingCount() >= 20) throw new Error('QUEUE_FULL');
    if (sessionId && !this.store.session(sessionId)) throw new Error('NOT_FOUND');
    const session = sessionId ?? this.store.createSession(prompt.slice(0, 80)).id;
    return this.store.enqueue(prompt, session, this.mode);
  }
  kick() { if (!this.active && !this.stopping) this.active = this.drain().finally(() => { this.active = undefined; }); return this.active; }
  private async drain() {
    while (!this.stopping) {
      const id = this.store.queued(); if (!id) return;
      const r = this.store.research(id)!;
      if (r.mode !== this.mode) { this.store.status(id, 'mode_changed'); continue; }
      this.store.status(id, 'running');
      try { this.store.finish(id, await this.runner(r.prompt)); } catch { this.store.status(id, 'failed'); }
    }
  }
  async close() { this.stopping = true; await this.active; }
}
