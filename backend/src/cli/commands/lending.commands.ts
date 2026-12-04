import { SmeAdoption } from '#modules/lending/adoption/application/sme-adoption.service.js';
import { centsToDecimal } from '#modules/lending/domain/money.js';
import { AccountingUseCases } from '#modules/lending/ledger/application/accounting.use-cases.js';
import { LendingMaintenance } from '#modules/lending/operations/application/lending-maintenance.service.js';
import type { CliCommand } from '../kernel/command.js';
import { ExitCode } from '../kernel/errors.js';
import { seedLendingDemo } from '../support/lending-demo.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const maintenance: CliCommand = {
  name: 'lending:maintenance',
  summary: 'Run the lending maintenance pass (once, or as a worker with --watch)',
  description: [
    'Expires unconfirmed wallet payments, sends queued disbursements, accrues every',
    'active loan to today, and sends the day’s reminders. Every step is idempotent.',
    'For deployments that run maintenance outside the API process',
    '(LENDING_MAINTENANCE_JOB=false): schedule it, or keep it running with --watch.',
  ].join('\n'),
  options: [
    {
      name: 'watch',
      type: 'boolean',
      description: 'Keep running, one pass every WORKER_INTERVAL_SECONDS',
    },
  ],
  examples: ['lending:maintenance', 'lending:maintenance --watch', 'lending:maintenance --json'],
  async run({ get, config, options, out }) {
    const service = get<LendingMaintenance>(LendingMaintenance);
    const pass = async () => {
      const startedAt = Date.now();
      const summary = await service.run();
      out.emit({ ...summary, durationMs: Date.now() - startedAt }, () => {
        out.keyValues([
          ['Business date', summary.businessDate],
          ['Payments expired', summary.expiredPayments],
          ['Disbursements sent', summary.disbursements?.attempted ?? 0],
          ['Marked unknown', summary.disbursements?.markedUnknown ?? 0],
          ['Booked, payout to reconcile', summary.disbursements?.bookedUnconfirmed ?? 0],
          ['Loans accrued', summary.accrual?.processed ?? 0],
          ['Accrual failures', summary.accrual?.failed ?? 0],
          ['Due reminders', summary.reminders ?? 'not due'],
          ['Overdue notices', summary.overdueNotices ?? 'not due'],
          ['Document reminders', summary.documentReminders ?? 'not due'],
          ['Old receipts removed', summary.receiptsRemoved ?? 'not due'],
          ['Branches asked of core banking', summary.branchesAsked ?? 'not due'],
          ['Duration', `${Date.now() - startedAt} ms`],
        ]);
      });
      return summary;
    };

    if (!options.flag('watch')) {
      const summary = await pass();
      return (summary.accrual?.failed ?? 0) > 0 ? ExitCode.CHECK_FAILED : ExitCode.OK;
    }

    const seconds = config.lending.maintenance.intervalSeconds;
    out.info(`Running every ${seconds}s. Stop with Ctrl+C.`);
    let stopping = false;
    const stop = () => {
      stopping = true;
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    while (!stopping) {
      try {
        await pass();
      } catch (error) {
        out.error(`Pass failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (let waited = 0; waited < seconds && !stopping; waited += 1) await sleep(1000);
    }
    return ExitCode.OK;
  },
};

const ledgerVerify: CliCommand = {
  name: 'lending:ledger-verify',
  summary: 'Prove every lending provider’s books reconcile',
  description:
    'Exit code 2 when any check fails — schedule it (cron, pipeline) and alert on a non-zero exit.',
  examples: ['lending:ledger-verify', 'lending:ledger-verify --json'],
  async run({ get, out }) {
    const checks = await get<AccountingUseCases>(AccountingUseCases).verify(null);
    const failed = checks.filter((c) => !c.ok);
    out.emit({ passed: checks.length - failed.length, total: checks.length, checks }, () => {
      out.table(
        [
          { header: 'RESULT', value: (c) => (c.ok ? 'ok' : 'FAIL') },
          { header: 'PROVIDER', value: (c) => c.providerName },
          { header: 'CHECK', value: (c) => c.check },
          { header: 'EXPECTED', value: (c) => centsToDecimal(c.expected), align: 'right' },
          { header: 'FOUND', value: (c) => centsToDecimal(c.actual), align: 'right' },
        ],
        checks,
      );
      out.line();
      if (failed.length) out.error(`${failed.length} of ${checks.length} checks FAILED.`);
      else out.success(`${checks.length}/${checks.length} checks passed.`);
    });
    return failed.length ? ExitCode.CHECK_FAILED : ExitCode.OK;
  },
};

const backfillPhones: CliCommand = {
  name: 'lending:backfill-phones',
  summary: 'Record every borrower’s current number in their phone history (adopted SME database)',
  mutates: true,
  audit: { action: 'CLI_LENDING_BACKFILL_PHONES', category: 'SYSTEM', resourceType: 'Borrower' },
  examples: ['lending:backfill-phones'],
  async run({ get, out, auditTarget }) {
    const result = await get<SmeAdoption>(SmeAdoption).backfillPhones();
    auditTarget(null, { added: result.added, conflicts: result.conflicts.length });
    out.emit(result, () => {
      for (const phone of result.conflicts) {
        out.warn(`${phone} is recorded against another borrower; left alone.`);
      }
      out.success(`${result.added} number(s) recorded; ${result.present} already present.`);
    });
    return ExitCode.OK;
  },
};

const migrateDocuments: CliCommand = {
  name: 'lending:migrate-documents',
  summary:
    'Move products and waiting applications onto the document catalogue (adopted SME database)',
  description: [
    'Each free-text document a product asked for becomes a document type of its provider,',
    'and uploads on applications still waiting for review become the borrower’s documents.',
    'A document every borrower should give is better as a bank document: create it under',
    'Document types, then untick the provider copy. Safe to run repeatedly.',
  ].join('\n'),
  mutates: true,
  audit: {
    action: 'CLI_LENDING_MIGRATE_DOCUMENTS',
    category: 'SYSTEM',
    resourceType: 'DocumentType',
  },
  examples: ['lending:migrate-documents'],
  async run({ get, out, auditTarget }) {
    const result = await get<SmeAdoption>(SmeAdoption).migrateDocuments();
    auditTarget(null, {
      productsMoved: result.productsMoved,
      typesCreated: result.typesCreated,
      uploadsQueued: result.uploadsQueued,
    });
    out.emit(result, () => {
      for (const p of result.products) out.info(`${p.name}: asks for ${p.documents.join(', ')}`);
      out.success(
        `${result.productsMoved} product(s) moved onto the catalogue, ${result.typesCreated} document type(s) created, ${result.uploadsQueued} upload(s) queued for review.`,
      );
    });
    return ExitCode.OK;
  },
};

const migrateStaff: CliCommand = {
  name: 'lending:migrate-staff',
  summary: 'Move SME Lending’s staff accounts to AppCore users (adopted SME database)',
  description: [
    'Run once after db:setup and permissions:sync. People keep their e-mail, password,',
    'role and provider scope, and everything they did keeps pointing at them. Accounts',
    'already moved are skipped. --dry-run shows what would happen and changes nothing.',
  ].join('\n'),
  options: [
    { name: 'dry-run', type: 'boolean', description: 'Show what would happen; change nothing' },
  ],
  mutates: (options) => !options.flag('dry-run'),
  audit: { action: 'CLI_LENDING_MIGRATE_STAFF', category: 'SECURITY', resourceType: 'User' },
  examples: [
    'lending:migrate-staff --dry-run',
    'lending:migrate-staff --reason "CHG-2041 go-live"',
  ],
  async run({ get, options, out, auditTarget }) {
    const dryRun = options.flag('dry-run');
    const result = await get<SmeAdoption>(SmeAdoption).migrateStaff({ dryRun });
    auditTarget(null, {
      dryRun,
      found: result.found,
      moved: result.moved,
      skipped: result.skipped,
    });
    out.emit({ dryRun, ...result }, () => {
      out.info(`${result.found} SME staff account(s) found.${dryRun ? ' (dry run)' : ''}`);
      out.table(
        [
          { header: 'E-MAIL', value: (l) => l.email },
          { header: 'USERNAME', value: (l) => l.username },
          { header: 'ROLE', value: (l) => `${l.role}${l.roleCreated ? ' (new)' : ''}` },
          { header: 'PROVIDER-SCOPED', value: (l) => (l.providerScoped ? 'yes' : '') },
          { header: 'JOINS EXISTING', value: (l) => (l.joinsExisting ? 'yes' : '') },
        ],
        result.lines,
      );
      if (result.pendingLegacyChanges > 0) {
        out.warn(
          `${result.pendingLegacyChanges} change request(s) were still waiting for approval in SME. They are not carried into the approval queue: decide them in SME before the switch, or have their makers submit them again.`,
        );
      }
      if (dryRun) out.info(`Nothing was changed (${result.skipped} already moved earlier).`);
      else
        out.success(`${result.moved} account(s) moved, ${result.skipped} already moved earlier.`);
    });
    return ExitCode.OK;
  },
};

const seedDemo: CliCommand = {
  name: 'lending:seed-demo',
  summary:
    'Load the lending demo data: providers, products, borrowers, loans in every state (never in production)',
  description: [
    'Built by calling the real services on back-dated business days, so every figure is what',
    'the platform would have produced. Everything is namespaced (provider codes DEMO-*, phones',
    '25191000xxxx): --reset removes it first, --reset-only just removes it. Ends by verifying the ledger.',
  ].join('\n'),
  options: [
    {
      name: 'reset',
      type: 'boolean',
      description: 'Remove the demo data first, then load it again',
    },
    { name: 'reset-only', type: 'boolean', description: 'Remove the demo data and stop' },
  ],
  mutates: true,
  destructive: (options) => options.flag('reset') || options.flag('reset-only'),
  audit: { action: 'CLI_LENDING_SEED_DEMO', category: 'SYSTEM' },
  examples: ['lending:seed-demo', 'lending:seed-demo --reset --yes'],
  async run({ get, config, options, out, auditTarget }) {
    if (config.app.isProduction) {
      out.error('The demo data is never loaded in production.');
      return ExitCode.REFUSED;
    }
    const result = await seedLendingDemo(get, {
      reset: options.flag('reset'),
      resetOnly: options.flag('reset-only'),
    });
    const failed = result.checks.filter((c) => !c.ok);
    auditTarget(null, { status: result.status, loansByStatus: result.loansByStatus });
    out.emit(result, () => {
      if (result.removed) {
        out.info(
          `Removed demo data (${result.removed.providers} providers, ${result.removed.loans} loans).`,
        );
      }
      if (result.status === 'ALREADY_PRESENT') {
        out.info('Demo data already present. Run with --reset to rebuild it.');
        return;
      }
      if (result.status === 'RESET') return;
      if (result.accrual) {
        out.info(
          `Accrual batch: ${result.accrual.processed} loans, ${result.accrual.posted} journals, interest ${result.accrual.interest}, penalty ${result.accrual.penalty}, failed ${result.accrual.failed}`,
        );
      }
      out.keyValues(Object.entries(result.loansByStatus));
      for (const f of failed) out.error(`FAILED ${f.providerName}: ${f.check}`);
      out.success(
        `Ledger verification: ${result.checks.length - failed.length}/${result.checks.length} checks passed.`,
      );
    });
    return failed.length ? ExitCode.CHECK_FAILED : ExitCode.OK;
  },
};

export const lendingCommands: CliCommand[] = [
  seedDemo,
  maintenance,
  ledgerVerify,
  backfillPhones,
  migrateDocuments,
  migrateStaff,
];
