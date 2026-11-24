/**
 * One-off: adapts AppCore's Prisma repositories from PostgreSQL to SQL Server.
 *
 *   node ../tools/migration/sqlserver-repositories.mjs      (from backend/)
 *
 *   Json columns        → JSON text (core/infrastructure/prisma/json-column.ts)
 *   enum columns        → strings, narrowed to the domain type on read
 *   mode: 'insensitive' → removed (SQL Server collations compare case-insensitively)
 *   skipDuplicates      → insert only the missing rows
 *   advisory lock, nextval, set_config → sp_getapplock, NEXT VALUE FOR, a purge lock
 */
import { readFileSync, writeFileSync } from 'node:fs';

function ed(p, pairs) {
  let s = readFileSync(p, 'utf8');
  const crlf = s.includes('\r\n');
  s = s.split('\r\n').join('\n');
  for (const [a, b] of pairs) {
    if (a instanceof RegExp) {
      if (!a.test(s)) {
        console.error('MISSING', p, String(a).slice(0, 70));
        continue;
      }
      s = s.replace(a, b);
      continue;
    }
    if (!s.includes(a)) {
      console.error('MISSING', p, a.slice(0, 70));
      continue;
    }
    s = s.split(a).join(b);
  }
  writeFileSync(p, crlf ? s.split('\n').join('\r\n') : s);
}

const m = 'src/modules/';
const INSENSITIVE = /, mode: 'insensitive' \}/g;

ed(m + 'approvals/infrastructure/prisma-approval.repository.ts', [
  ['payload: (r.payload as Record<string, unknown>) ?? {},', 'payload: fromJsonColumn<Record<string, unknown>>(r.payload, {}),'],
  ['before: (r.before as Json) ?? null,', 'before: fromJsonColumn<Json>(r.before, null),'],
  ['after: (r.after as Json) ?? null,', 'after: fromJsonColumn<Json>(r.after, null),'],
  ['    status: r.status,\n    maker:', "    status: r.status as ApprovalRequest['status'],\n    maker:"],
  ['checkerPermissions: r.checkerPermissions,', 'checkerPermissions: fromJsonColumn<string[]>(r.checkerPermissions, []),'],
  ['result: (r.result as Json) ?? null,', 'result: fromJsonColumn<Json>(r.result, null),'],
  ['const json = (v: Json) => (v ?? undefined) as Prisma.InputJsonValue | undefined;', 'const json = (v: Json) => toNullableJsonColumn(v);'],
  ['payload: s.payload as Prisma.InputJsonValue,', 'payload: toJsonColumn(s.payload),'],
  ['checkerPermissions: s.checkerPermissions,', 'checkerPermissions: toJsonColumn(s.checkerPermissions),'],
  [INSENSITIVE, ' }'],
]);

const lock = (resource, failure) =>
  `"DECLARE @rc int; EXEC @rc = sp_getapplock @Resource = N'${resource}', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000; IF @rc < 0 THROW 51001, '${failure}', 1;"`;

ed(m + 'audit/infrastructure/prisma-audit-record.repository.ts', [
  [
    "const CHAIN_LOCK = 'SELECT pg_advisory_xact_lock(7300001)';",
    `/** Serialises chain writers; owned by the transaction, released at commit or rollback. */
const CHAIN_LOCK =
  ${lock('appcore:audit-chain', 'Could not lock the audit chain')};
/** Authorises DELETE on audit_logs for this transaction only (see the audit_logs trigger). */
const PURGE_LOCK =
  ${lock('appcore:audit-purge', 'Could not start the audit purge')};`,
  ],
  ['  outcome: r.outcome,\n  errorCode: r.errorCode,', "  outcome: r.outcome as AuditRecord['outcome'],\n  errorCode: r.errorCode,"],
  ['metadata: (r.metadata as Record<string, unknown> | null) ?? null,', 'metadata: fromJsonColumn<Record<string, unknown> | null>(r.metadata, null),'],
  [/SELECT nextval\(pg_get_serial_sequence\('"audit_logs"', 'seq'\)\) AS seq`/, 'SELECT NEXT VALUE FOR dbo.audit_logs_seq AS seq`'],
  ['metadata: (row.metadata ?? undefined) as Prisma.InputJsonValue | undefined,', 'metadata: toNullableJsonColumn(row.metadata),'],
  [INSENSITIVE, ' }'],
  ["      await tx.$executeRawUnsafe(`SELECT set_config('appcore.audit_purge', 'on', true)`);", '      await tx.$executeRawUnsafe(PURGE_LOCK);'],
]);

ed(m + 'notifications/infrastructure/prisma-notification.repository.ts', [
  ['  severity: n.severity,\n  template: n.template,', "  severity: n.severity as NotificationRecord['severity'],\n  template: n.template,"],
  ['params: (n.params as Record<string, string | number | null> | null) ?? null,', 'params: fromJsonColumn<Record<string, string | number | null> | null>(n.params, null),'],
  ['params: draft.params ?? undefined,', 'params: toNullableJsonColumn(draft.params),'],
  [INSENSITIVE, ' }'],
]);

ed(m + 'reference-data/infrastructure/prisma-reference-data.repository.ts', [
  ['attributes: (r.attributes as unknown as AttributeDefinition[]) ?? [],', 'attributes: fromJsonColumn<AttributeDefinition[]>(r.attributes, []),'],
  ['attributes: s.attributes as unknown as Prisma.InputJsonValue,', 'attributes: toJsonColumn(s.attributes),'],
  ['labels: (r.labels as Record<string, string>) ?? {},', 'labels: fromJsonColumn<Record<string, string>>(r.labels, {}),'],
  ['attributes: (r.attributes as Record<string, AttributeValue>) ?? {},', 'attributes: fromJsonColumn<Record<string, AttributeValue>>(r.attributes, {}),'],
  ['      labels: s.labels,\n', '      labels: toJsonColumn(s.labels),\n'],
  ['      attributes: s.attributes,\n    };\n  }\n}', '      attributes: toJsonColumn(s.attributes),\n    };\n  }\n}'],
]);

ed(m + 'compliance/infrastructure/prisma-retention-run.repository.ts', [
  ['results: results as unknown as Prisma.InputJsonValue,', 'results: toJsonColumn(results),'],
  ['        status: r.status,\n', "        status: r.status as RetentionRunRecord['status'],\n"],
  ['results: (r.results as unknown as RetentionPolicyResult[]) ?? [],', 'results: fromJsonColumn<RetentionPolicyResult[]>(r.results, []),'],
]);

ed(m + 'settings/infrastructure/prisma-setting.store.ts', [
  ['value: row.value as SettingValue,', 'value: fromJsonColumn<SettingValue>(row.value, null),'],
  [
    'create: { key, value, updatedBy: actorId },\n          update: { value, updatedBy: actorId },',
    'create: { key, value: toJsonColumn(value), updatedBy: actorId },\n          update: { value: toJsonColumn(value), updatedBy: actorId },',
  ],
]);

ed(m + 'roles/infrastructure/prisma-role.repository.ts', [
  [
    '    await this.db.rolePermission.createMany({\n      data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),\n      skipDuplicates: true,\n    });',
    `    // createMany({ skipDuplicates }) does not exist on SQL Server: insert only what is missing.
    const linked = new Set(
      (
        await this.db.rolePermission.findMany({
          where: { roleId: role.id },
          select: { permissionId: true },
        })
      ).map((l) => l.permissionId),
    );
    const missing = perms.filter((p) => !linked.has(p.id));
    if (missing.length) {
      await this.db.rolePermission.createMany({
        data: missing.map((p) => ({ roleId: role.id, permissionId: p.id })),
      });
    }`,
  ],
]);

ed(m + 'users/infrastructure/prisma-user.repository.ts', [
  [
    '    await this.db.userRole.createMany({\n      data: roles.map((r) => ({ userId: user.id, roleId: r.id, assignedBy: user.updatedBy })),\n      skipDuplicates: true,\n    });',
    `    // createMany({ skipDuplicates }) does not exist on SQL Server: insert only what is missing.
    const assigned = new Set(
      (
        await this.db.userRole.findMany({ where: { userId: user.id }, select: { roleId: true } })
      ).map((l) => l.roleId),
    );
    const missing = roles.filter((r) => !assigned.has(r.id));
    if (missing.length) {
      await this.db.userRole.createMany({
        data: missing.map((r) => ({ userId: user.id, roleId: r.id, assignedBy: user.updatedBy })),
      });
    }`,
  ],
]);

ed(m + 'users/infrastructure/user.persistence-mapper.ts', [
  ['        status: r.status,\n', '        status: r.status as UserStatus,\n'],
  ['        mfaMethod: r.mfaMethod,\n', '        mfaMethod: r.mfaMethod as MfaMethod | null,\n'],
]);

ed(m + 'lending/application/reports.ts', [[INSENSITIVE, ' }']]);
ed('src/core/infrastructure/prisma/prisma-base.repository.ts', [[INSENSITIVE, ' }']]);

// Import the JSON helpers where they are now used.
for (const f of [
  'approvals/infrastructure/prisma-approval.repository.ts',
  'audit/infrastructure/prisma-audit-record.repository.ts',
  'notifications/infrastructure/prisma-notification.repository.ts',
  'reference-data/infrastructure/prisma-reference-data.repository.ts',
  'compliance/infrastructure/prisma-retention-run.repository.ts',
  'settings/infrastructure/prisma-setting.store.ts',
]) {
  let s = readFileSync(m + f, 'utf8');
  if (s.includes('json-column.js')) continue;
  const crlf = s.includes('\r\n');
  s = s.split('\r\n').join('\n');
  const names = ['fromJsonColumn', 'toJsonColumn', 'toNullableJsonColumn'].filter((n) =>
    new RegExp(`\\b${n}[(<]`).test(s),
  );
  const imp = `import { ${names.join(', ')} } from '#core/infrastructure/prisma/json-column.js';\n`;
  const last = [...s.matchAll(/^import [\s\S]*?;\n/gm)].pop();
  const at = last.index + last[0].length;
  s = s.slice(0, at) + imp + s.slice(at);
  writeFileSync(m + f, crlf ? s.split('\n').join('\r\n') : s);
}
console.log('done');
