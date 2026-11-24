/**
 * One-off: builds backend/prisma/schema.prisma for SQL Server from
 *
 *   • AppCore's schema (PostgreSQL)  → the framework tables, in SQL Server terms
 *   • SME-L's schema (SQL Server)    → the lending tables, EXACTLY as they exist
 *     in the SME database (same table and column names), so SME-new runs on the
 *     existing database and its data.
 *
 *   node tools/migration/convert-schema.mjs <appcore/backend/prisma/schema.prisma> \
 *        <SME-L/prisma/schema.prisma> <SME-new/backend/prisma/schema.prisma>
 *
 * SQL Server (through Prisma) has no enums, JSON columns or scalar lists:
 *   enum          → NVARCHAR; the allowed values live in src/core/domain/db-enums.ts
 *   Json          → NVARCHAR(MAX) holding JSON text (repositories parse / stringify)
 *   String[]      → NVARCHAR(MAX) holding a JSON array
 *   @db.Uuid      → VARCHAR(36)   (uniqueidentifier would upper-case the ids)
 *   VARCHAR(n)    → NVARCHAR(n)   (names are written in Amharic too)
 *   autoincrement on a non-key column → a SEQUENCE (see the migration)
 *   UNIQUE over nullable columns → filtered unique index (see the migration)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , appcorePath, smePath, targetPath] = process.argv;
const read = (path) => readFileSync(path, 'utf8').split('\r\n').join('\n');

// ── AppCore ──────────────────────────────────────────────────────────────────
let appcore = read(appcorePath);
const enums = [...appcore.matchAll(/^enum (\w+) \{[\s\S]*?^\}\n/gm)].map((m) => m[1]);
appcore = appcore.replace(/^enum \w+ \{[\s\S]*?^\}\n\n?/gm, '');
appcore = appcore.replace(/datasource db \{[\s\S]*?\}/, 'datasource db {\n  provider = "sqlserver"\n}');

appcore = appcore
  .split('\n')
  .map((line) => {
    const field = /^(\s+)(\w+)(\s+)(\w+)(\[\]|\?)?(.*)$/.exec(line);
    if (!field || line.trim().startsWith('//') || line.trim().startsWith('@@')) return line;
    let [, indent, name, gap, type, modifier = '', rest] = field;
    if (enums.includes(type)) {
      type = 'String';
      rest = `${rest.replace(/@default\((\w+)\)/, '@default("$1")')} @db.NVarChar(32)`;
    } else if (type === 'Json') {
      type = 'String';
      rest = `${rest} @db.NVarChar(Max)`;
    } else if (type === 'String' && modifier === '[]') {
      modifier = '';
      rest = `${rest} @default("[]") @db.NVarChar(Max)`;
    }
    rest = rest
      .replace(/@db\.Uuid/g, '@db.VarChar(36)')
      .replace(/\s*@db\.Timestamptz\(3\)/g, '')
      .replace(/@db\.VarChar\((\d+)\)/g, (m, n) => (n === '36' ? m : `@db.NVarChar(${n})`))
      .replace(/\s*@default\(autoincrement\(\)\)/, '');
    return `${indent}${name}${gap}${type}${modifier}${rest}`.replace(/\s+$/, '');
  })
  .join('\n')
  // NULLs are equal inside a SQL Server UNIQUE index: one user without an
  // external identity would block the next. The migration adds a filtered
  // unique index instead.
  .replace('@@unique([externalProvider, externalSubject])', '@@index([externalProvider, externalSubject])')
  .replace(
    '/// Chain position (order of sealing).',
    '/// Chain position (order of sealing), drawn from the sequence audit_logs_seq.',
  );

// ── Lending (SME-L, as it is in the database) ────────────────────────────────
const sme = read(smePath);
const LEGACY = { User: 'LegacyUser', Role: 'LegacyRole', Session: 'LegacySession', AuditLog: 'LegacyAuditLog' };
const blocks = [...sme.matchAll(/((?:^\/\/\/[^\n]*\n)*)^model (\w+) \{\n([\s\S]*?)^\}/gm)].map((m) => ({
  docs: m[1],
  name: m[2],
  body: m[3],
}));

const BASE_ENTITIES = new Set(['LoanProvider', 'LoanProduct', 'TaxRule', 'DocumentType', 'DataProvisioningConfig', 'EligibilityList']);

function lendingModel({ docs, name, body }) {
  let text = body;
  if (LEGACY[name]) {
    // Kept so the tables and their history stay in place; nothing reads them
    // after `npm run lending:migrate-staff` has moved the accounts to AppCore.
    text = text
      .replace(/^\s+createdChanges[^\n]*\n/m, '')
      .replace(/^\s+decidedChanges[^\n]*\n/m, '')
      .replace(/\bRole(\s+)@relation/, 'LegacyRole$1@relation')
      .replace(/^(\s+users\s+)User\[\]/m, '$1LegacyUser[]')
      .replace(/^(\s+sessions\s+)Session\[\]/m, '$1LegacySession[]')
      .replace(/^(\s+user\s+)User(\s)/m, '$1LegacyUser$2');
    const doc = `/// SME-L's own ${name} table (legacy). AppCore's ${name === 'AuditLog' ? 'audit trail' : name === 'Session' ? 'sessions' : `${name.toLowerCase()}s`} replaced it.\n`;
    return `${doc}model ${LEGACY[name]} {\n${text.replace(/\n+$/, '\n')}\n  @@map("${name}")\n}`;
  }
  if (name === 'PendingChange') {
    // Makers and checkers are AppCore users now: ids and names, no foreign key.
    text = text
      .replace(/^\s+createdBy\s+User[^\n]*\n/m, '')
      .replace(/^\s+decidedBy\s+User\?[^\n]*\n/m, '')
      .replace(/(\n\s+createdById\s+String[^\n]*)/, '$1\n  createdByName String    @default("") @db.NVarChar(160)')
      .replace(/(\n\s+decidedById\s+String\?[^\n]*)/, '$1\n  decidedByName String?   @db.NVarChar(160)');
  }
  // Catalogue records are AppCore entities: authorship, optimistic concurrency
  // (version) and soft delete, added to the existing tables as nullable or
  // defaulted columns, so existing rows and the SME application are unaffected.
  if (BASE_ENTITIES.has(name)) {
    // EligibilityList already records its author (createdById / updatedById).
    const authorship =
      name === 'EligibilityList'
        ? ''
        : '  createdBy   String?   @db.NVarChar(64)\n  updatedBy   String?   @db.NVarChar(64)\n';
    const base = `${authorship}  version     Int       @default(1)\n  deletedAt   DateTime?\n  deletedBy   String?   @db.NVarChar(64)`;
    text = text.replace(/(\n\s+updatedAt\s+DateTime[^\n]*)/, `$1\n${base}`);
  }
  if (name === 'LoanProvider') {
    text = text.replace(/^(\s+users\s+)User\[\]/m, '$1LegacyUser[]').replace(/\n+$/, '\n') + '  staffScopes       LendingStaffScope[]\n';
  }
  return `${docs}model ${name} {\n${text.replace(/\n+$/, '\n')}}`;
}

const lending = blocks.map(lendingModel).join('\n\n');

const staffScope = `/// Staff confined to one provider: they only ever see that provider's data.
/// Users themselves belong to AppCore; this is the lending module's own attribute.
model LendingStaffScope {
  userId      String       @id @db.VarChar(64)
  providerId  String
  provider    LoanProvider @relation(fields: [providerId], references: [id], onDelete: NoAction, onUpdate: NoAction)
  updatedById String?      @db.VarChar(64)
  updatedAt   DateTime     @updatedAt

  @@index([providerId])
}`;

const header = `// ── Lending (SME) ────────────────────────────────────────────────────────────
// The SME Lending tables, with the names they have in the existing database.
//   • Money is Decimal(18,2); the domain layer works in integer santim.
//   • Business dates are @db.Date (no time, no timezone).
//   • Status columns are strings; allowed values live in modules/lending/domain/types.ts.
//   • Financial rows are never deleted: relations use NoAction.
//   • Document numbers come from the sequences seq_loan_no, seq_application_no,
//     seq_receipt_no and seq_journal_no.
// ─────────────────────────────────────────────────────────────────────────────`;

writeFileSync(targetPath, `${appcore.replace(/\s+$/, '\n')}\n${header}\n\n${lending}\n\n${staffScope}\n`);
console.log(`AppCore: ${enums.length} enums became strings. Lending: ${blocks.length} models.`);
