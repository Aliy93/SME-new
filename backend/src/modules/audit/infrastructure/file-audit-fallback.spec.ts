import { appendFile, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import type { AuditEntry } from '#core/application/ports/audit-logger.port.js';
import type { AuditRecord } from '#core/domain/audit-record.js';
import { FileAuditFallback } from './file-audit-fallback.js';
import { AuditService } from '../application/audit.service.js';

const key = Buffer.alloc(32, 7);
let dir: string;
let down: boolean;
/** The trail: what the database holds, in chain order. */
let trail: Array<AuditRecord & { id: string }>;

const repository = {
  append: vi.fn((r: AuditRecord) => {
    if (down) return Promise.reject(new Error('Invalid object name audit_logs'));
    trail.push(r as AuditRecord & { id: string });
    return Promise.resolve();
  }),
  appendLate: vi.fn((r: AuditRecord & { id: string }) => {
    if (down) return Promise.reject(new Error('Invalid object name audit_logs'));
    if (!trail.some((t) => t.id === r.id)) trail.push(r);
    return Promise.resolve();
  }),
};
const config = () => ({ audit: { fallbackDir: dir } }) as unknown as AppConfig;
const fallback = () => new FileAuditFallback(config(), key);
const service = (f = fallback()) =>
  new AuditService(repository as never, { current: () => undefined } as never, f);

const entry = (action: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  action,
  category: 'SECURITY',
  actorId: 'u1',
  actorUsername: 'admin',
  resourceType: 'Role',
  resourceId: 'r1',
  outcome: 'SUCCESS',
  errorCode: null,
  metadata: { note: 'ሰላም' },
  ...over,
});
const files = () => readdir(dir).catch(() => [] as string[]);
const age = async (name: string, ms: number) => {
  const at = new Date(Date.now() - ms);
  await utimes(path.join(dir, name), at, at);
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'audit-fallback-'));
  down = false;
  trail = [];
  vi.clearAllMocks();
  for (const level of ['warn', 'error', 'fatal'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('an audit record the database refuses', () => {
  it('is kept, and reaches the trail once with its own id and time', async () => {
    const audit = service();
    await audit.record(entry('BEFORE'));
    down = true;
    const at = Date.now();
    await audit.record(entry('DURING'));
    expect(trail.map((r) => r.action)).toEqual(['BEFORE']);
    const kept = repository.append.mock.calls[1]![0];

    down = false;
    await audit.record(entry('AFTER'));
    await audit.replay();
    expect(trail.map((r) => r.action)).toEqual(['BEFORE', 'AFTER', 'DURING']);
    const late = trail[2]!;
    expect(late.id).toBe(kept.id);
    expect(late.occurredAt).toEqual(kept.occurredAt);
    expect(late.occurredAt.getTime()).toBeGreaterThanOrEqual(at);
    expect(late.metadata).toMatchObject({ note: 'ሰላም', writtenLateAt: expect.any(String) });
    await audit.replay();
    expect(trail).toHaveLength(3);
    expect(await files()).toEqual([]);
  });

  it('stays while the database stays down', async () => {
    const audit = service();
    down = true;
    await audit.record(entry('ONE'));
    await audit.record(entry('TWO'));
    await audit.replay();
    await audit.replay();
    expect(trail).toEqual([]);
    down = false;
    await audit.replay();
    expect(trail.map((r) => r.action)).toEqual(['ONE', 'TWO']);
  });

  it('is found by the next process when this one stops', async () => {
    down = true;
    await service().record(entry('LEFT_BEHIND'));
    down = false;
    const [name] = await files();
    const next = service();
    await next.replay();
    expect(trail, 'another process may still be writing to its file').toEqual([]);
    await age(name!, 60_000);
    await next.replay();
    expect(trail.map((r) => r.action)).toEqual(['LEFT_BEHIND']);
  });

  it('is written once when a replay stops half-way', async () => {
    down = true;
    const first = service();
    await first.record(entry('ONE'));
    await first.record(entry('TWO'));
    down = false;
    // A process claimed the file, wrote the first record and stopped.
    const [name] = await files();
    const lines = (await readFile(path.join(dir, name!), 'utf8')).split('\n').filter(Boolean);
    trail.push(JSON.parse((JSON.parse(lines[0]!) as { body: string }).body) as AuditRecord & { id: string });
    await writeFile(path.join(dir, 'claimed-old.ndjson'), lines.map((l) => `${l}\n`).join(''));
    await rm(path.join(dir, name!));
    await age('claimed-old.ndjson', 11 * 60_000);
    await service().replay();
    expect(trail.map((r) => r.action)).toEqual(['ONE', 'TWO']);
  });

  it('is never written when it was altered on disk', async () => {
    const audit = service();
    down = true;
    await audit.record(entry('ROLE_UPDATE'));
    await audit.record(entry('GENUINE'));
    down = false;
    const [name] = await files();
    const file = path.join(dir, name!);
    const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean);
    await writeFile(
      file,
      [lines[0]!.replace('ROLE_UPDATE', 'NOTHING_HERE'), lines[1], ''].join('\n'),
    );
    await appendFile(file, '{"body":"{}","mac":"00"}\nnot json\n');
    await audit.replay();
    expect(trail.map((r) => r.action)).toEqual(['GENUINE']);
    expect(await files()).toEqual(['rejected.ndjson']);
  });

  it('is said to be lost, loudly, only when the disk refuses it too', async () => {
    await writeFile(path.join(dir, 'a-file'), '');
    dir = path.join(dir, 'a-file', 'not-a-directory');
    down = true;
    await service().record(entry('LOST'));
    expect(Logger.prototype.fatal).toHaveBeenCalledOnce();
    dir = path.dirname(path.dirname(dir));
  });
});

describe('a value that is too long for its column', () => {
  it('is cut instead of costing the record', async () => {
    await service().record(
      entry('X'.repeat(200), { correlationId: 'c'.repeat(65), userAgent: 'u'.repeat(900) }),
    );
    expect(trail[0]!.action).toHaveLength(96);
    expect(trail[0]!.correlationId).toHaveLength(64);
    expect(trail[0]!.userAgent).toHaveLength(512);
  });
});
