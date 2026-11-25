import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { AuditFallback, KeptAuditRecord } from '../application/audit-fallback.port.js';
import { AUDIT_CHAIN_KEY } from '../application/audit-record.repository.js';

const PENDING = /^pending-[\w-]+\.ndjson$/;
const CLAIMED = /^claimed-[\w-]+\.ndjson$/;
/** A claim this old belongs to a process that stopped half-way; its records are claimed again. */
const ABANDONED_MS = 10 * 60_000;
/** Another process's file is left alone while it may still be writing to it. */
const IDLE_MS = 30_000;
const NEWLINE = 0x0a;

/**
 * Audit records on local disk (AUDIT_FALLBACK_DIR), one JSON line each, flushed
 * before the call returns. Every line carries an HMAC under the audit chain
 * key, so a line added or changed on disk is noticed instead of sealed into the
 * trail. Each process writes its own file; a replay claims a file by renaming
 * it, so two processes never replay the same one, and the trail skips ids it
 * already holds in case one stopped half-way.
 */
@Injectable()
export class FileAuditFallback implements AuditFallback {
  private readonly logger = new Logger('AuditFallback');
  private readonly directory: string;
  private readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = true;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(AUDIT_CHAIN_KEY) private readonly key: Buffer,
  ) {
    this.directory = path.resolve(config.audit.fallbackDir);
    this.file = path.join(this.directory, `pending-${process.pid}-${randomUUID()}.ndjson`);
  }

  get mayHavePending(): boolean {
    return this.pending;
  }

  keep(record: KeptAuditRecord): Promise<void> {
    return this.exclusively(async () => {
      this.pending = true;
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await this.appendLine(this.file, this.seal(record));
    });
  }

  replay(
    write: (record: KeptAuditRecord) => Promise<void>,
  ): Promise<{ written: number; waiting: number; rejected: number }> {
    return this.exclusively(async () => {
      const result = { written: 0, waiting: 0, rejected: 0 };
      const { files, left } = await this.claim();
      for (const file of files) {
        const waiting: KeptAuditRecord[] = [];
        for await (const line of this.lines(file)) {
          const record = this.open(line);
          if (!record) {
            result.rejected += 1;
            await this.appendLine(path.join(this.directory, 'rejected.ndjson'), line);
            this.logger.error('A kept audit record was altered on disk; it was set aside in rejected.ndjson');
            continue;
          }
          try {
            await write(record);
            result.written += 1;
          } catch {
            waiting.push(record);
          }
        }
        for (const record of waiting) await this.appendLine(this.file, this.seal(record));
        result.waiting += waiting.length;
        await unlink(file);
      }
      this.pending = result.waiting > 0 || left > 0;
      return result;
    });
  }

  /** The lines of a claimed file, with any its first owner was still writing when it was claimed. */
  private async *lines(file: string): AsyncGenerator<string> {
    let done = 0;
    for (;;) {
      const bytes = await readFile(file);
      const end = bytes.lastIndexOf(NEWLINE) + 1;
      if (end <= done) return;
      yield* bytes.subarray(done, end).toString('utf8').split('\n').filter(Boolean);
      done = end;
    }
  }

  /** Takes over every waiting file: this process's, and those of processes that are gone. */
  private async claim(): Promise<{ files: string[]; left: number }> {
    const names = await readdir(this.directory).catch(() => [] as string[]);
    const files: string[] = [];
    let left = 0;
    for (const name of names) {
      if (!PENDING.test(name) && !CLAIMED.test(name)) continue;
      const from = path.join(this.directory, name);
      const free =
        from === this.file || (await this.untouchedFor(from, PENDING.test(name) ? IDLE_MS : ABANDONED_MS));
      const to = path.join(this.directory, `claimed-${randomUUID()}.ndjson`);
      if (free && (await rename(from, to).then(() => true, () => false))) files.push(to);
      else left += 1;
    }
    return { files, left };
  }

  private async untouchedFor(file: string, ms: number): Promise<boolean> {
    const info = await stat(file).catch(() => null);
    return info !== null && Date.now() - info.mtimeMs > ms;
  }

  private seal(record: KeptAuditRecord): string {
    const body = JSON.stringify(record);
    return JSON.stringify({ body, mac: this.mac(body) });
  }

  private open(line: string): KeptAuditRecord | null {
    try {
      const { body, mac } = JSON.parse(line) as { body: string; mac: string };
      const expected = Buffer.from(this.mac(body), 'hex');
      const actual = Buffer.from(mac, 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
      const record = JSON.parse(body) as KeptAuditRecord;
      return { ...record, occurredAt: new Date(record.occurredAt) };
    } catch {
      return null;
    }
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update('audit-fallback|').update(body).digest('hex');
  }

  private async appendLine(file: string, line: string): Promise<void> {
    const handle = await open(file, 'a', 0o600);
    try {
      await handle.write(`${line}\n`);
      await handle.datasync();
    } finally {
      await handle.close();
    }
  }

  /** One file operation at a time in this process. */
  private exclusively<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
