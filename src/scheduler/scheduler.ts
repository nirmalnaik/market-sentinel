import type { Runtime } from '../app/runtime.js';
import type { ToolExecution } from '../tools/registry.js';

export class Scheduler {
  private active: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopping = false;
  constructor(private runtime: Runtime) {}
  start() { this.timer = setInterval(() => { void this.tick().catch(() => {}); }, 1000); void this.runtime.kick(); }
  tick(now = Date.now()) { if (!this.active && !this.stopping) this.active = this.run(now).finally(() => { this.active = undefined; }); return this.active ?? Promise.resolve(); }
  private async run(now: number) {
    const { store, provider } = this.runtime;
    for (const job of store.jobs().filter(j => !j.paused && j.nextRun <= now)) {
      if (this.stopping) return;
      const runId = store.beginJob(job.id), evidence: ToolExecution[] = [];
      store.saveJob({ ...job, status: 'running' });
      let status = 'completed';
      try {
        const symbols = store.watchlists().find(w => w.id === job.watchlistId)?.symbols ?? [];
        for (const symbol of symbols) {
          const result = await provider.execute('get_stock_price', { symbol }, AbortSignal.timeout(15000)); evidence.push(result);
          const current = store.jobs().find(j => j.id === job.id);
          if (!current || current.paused || current.watchlistId !== job.watchlistId || current.direction !== job.direction || current.threshold !== job.threshold || this.stopping) { status = 'cancelled'; break; }
          if (result.status !== 'success' || typeof result.result.price !== 'number' || !Number.isFinite(result.result.price)) { status = 'provider_error'; continue; }
          const matched = job.direction === 'above' ? result.result.price > job.threshold : result.result.price < job.threshold;
          if (matched && !store.matched(job.id, symbol)) {
            store.transaction(() => {
              const research = this.runtime.submit(`Research ${symbol}: get its company profile and market news.`);
              store.alert(job.id, symbol, { direction: job.direction, threshold: job.threshold, observation: result.result, observedAt: new Date().toISOString() }, research.id);
              store.setMatched(job.id, symbol, true);
            });
          } else if (!matched) store.setMatched(job.id, symbol, false);
        }
      } catch { status = 'failed'; }
      finally {
        store.finishJob(runId, status, evidence);
        const current = store.jobs().find(j => j.id === job.id);
        if (current) store.saveJob({ ...current, nextRun: Date.now() + current.intervalMs, status });
        void this.runtime.kick();
      }
    }
  }
  async close() { this.stopping = true; clearInterval(this.timer); await this.active; }
}
