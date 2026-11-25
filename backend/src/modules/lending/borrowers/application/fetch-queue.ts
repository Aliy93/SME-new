/**
 * Runs a limited number of slow jobs at a time; the rest wait their turn, first
 * come first served. Asking for a key that is already waiting or running joins
 * that job. Past `maxWaiting` a job is dropped: a rush of borrowers must not
 * become a rush of statement requests at the bank.
 */
export class FetchQueue {
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly waiting: Array<() => void> = [];
  private active = 0;

  constructor(private readonly limits: { workers: number; maxWaiting: number }) {}

  has(key: string): boolean {
    return this.jobs.has(key);
  }

  get state(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.waiting.length };
  }

  /** The job of `key`, started or joined; null when too many are waiting. Never rejects. */
  run(key: string, task: () => Promise<void>): Promise<void> | null {
    const current = this.jobs.get(key);
    if (current) return current;
    const full = this.active >= this.limits.workers;
    if (full && this.waiting.length >= this.limits.maxWaiting) return null;
    const job = this.take(task).finally(() => this.jobs.delete(key));
    this.jobs.set(key, job);
    return job;
  }

  private async take(task: () => Promise<void>): Promise<void> {
    if (this.active >= this.limits.workers) {
      // A finishing job hands its slot straight over, so the limit and the order hold.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      await task();
    } catch {
      // The task reports its own failures.
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}
