/**
 * One-off: the hand-made corrections after split-pages.mjs. Each moves a
 * computation to the side that can do it: database and environment questions
 * to the backend view, React (icons, JSX, colours) to the frontend page. The
 * business logic is unchanged.
 *
 *   node tools/migration/fix-views.mjs            (from SME-new/)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const V = 'backend/src/modules/lending/presentation/views/';
const P = 'frontend/src/features/lending/pages/';
const problems = [];

function edit(file, fn) {
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  if (after === before) problems.push(`no change: ${file}`);
  writeFileSync(file, after);
}

function rep(file, pairs) {
  edit(file, (text) => {
    let out = text;
    for (const [from, to] of pairs) {
      if (!out.includes(from)) {
        problems.push(`missing in ${file}: ${from.slice(0, 70)}`);
        continue;
      }
      out = out.split(from).join(to);
    }
    return out;
  });
}

/** Adds code before the view's final return and names to what it returns. */
function viewAdd(file, { imports = [], code = '', names = [], drop = [] }) {
  edit(V + file, (text) => {
    let out = text;
    const at = out.lastIndexOf('  return { ');
    const end = out.indexOf('};', at);
    const current = out
      .slice(at + '  return { '.length, end)
      .replace(/\s*$/, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((n) => !drop.includes(n));
    const all = [...new Set([...current, ...names])].sort();
    out = `${out.slice(0, at)}${code ? `${code}\n` : ''}  return { ${all.join(', ')} ${out.slice(end)}`;
    return `${imports.join('\n')}${imports.length ? '\n' : ''}${out}`;
  });
}

/** Adds/removes names in the page's `const { … } = await loadView(…)` (or `= __view`). */
function pageNames(file, { add = [], drop = [] }) {
  edit(P + file, (text) => {
    const re = /const \{ ([^}]*) \} = (await loadView\([^;]*\)|__view);/;
    const m = re.exec(text);
    if (!m) {
      problems.push(`no loadView destructuring in ${file}`);
      return text;
    }
    const names = m[1].split(',').map((s) => s.trim()).filter((n) => n && !drop.includes(n));
    const all = [...new Set([...names, ...add])].sort();
    return text.replace(re, `const { ${all.join(', ')} } = ${m[2]};`);
  });
}

const dropImport = (file, pattern) =>
  edit(file, (text) => text.replace(new RegExp(`^import [^\\n]*${pattern}[^\\n]*\\n`, 'm'), ''));

// ── Views that imported UI code ──────────────────────────────────────────────

// Dashboard: the attention list names its icon; the page draws it.
dropImport(V + 'admin/index.view.ts', "from 'lucide-react");
rep(V + 'admin/index.view.ts', [
  ['icon: ClipboardList }', "icon: 'ClipboardList' }"],
  ['icon: FileCheck2 }', "icon: 'FileCheck2' }"],
  ['icon: CheckSquare }', "icon: 'CheckSquare' }"],
  ['icon: AlertTriangle }', "icon: 'AlertTriangle' }"],
  ['icon: Send }', "icon: 'Send' }"],
  ['x is { href: string; text: string; icon: typeof ClipboardList }', 'x is { href: string; text: string; icon: AttentionIcon }'],
]);
edit(V + 'admin/index.view.ts', (t) =>
  t.replace(
    '\n/** Data for',
    "\ntype AttentionIcon = 'ClipboardList' | 'FileCheck2' | 'CheckSquare' | 'AlertTriangle' | 'Send';\n\n/** Data for",
  ),
);
pageNames('admin/page.tsx', { drop: ['attention'], add: ['attention: attentionData'] });
rep(P + 'admin/page.tsx', [
  [
    "} = await loadView('admin', '', props);",
    "} = await loadView('admin', '', props);\n  const attention = (attentionData as { href: string; text: string; icon: keyof typeof ATTENTION_ICONS }[]).map((a) => ({ ...a, icon: ATTENTION_ICONS[a.icon] }));",
  ],
]);
edit(P + 'admin/page.tsx', (t) =>
  t.replace(
    "import { loadView",
    "import { AlertTriangle as AttentionAlert, CheckSquare, ClipboardList, FileCheck2, Send as AttentionSend } from 'lucide-react';\n\nconst ATTENTION_ICONS = { ClipboardList, FileCheck2, CheckSquare, AlertTriangle: AttentionAlert, Send: AttentionSend };\nimport { loadView",
  ),
);

// Borrower product: same for the facts list; the brand colour is worked out on the page.
dropImport(V + 'app/products/$id.view.ts', "from 'lucide-react");
dropImport(V + 'app/products/$id.view.ts', "lib/brand");
rep(V + 'app/products/$id.view.ts', [
  ['const facts: { icon: typeof Coins; label: string; value: string }[] = [', "const facts: { icon: 'CalendarDays' | 'Coins' | 'Percent' | 'ShieldCheck'; label: string; value: string }[] = ["],
  ['icon: CalendarDays,', "icon: 'CalendarDays',"],
  ["{ icon: Coins, label", "{ icon: 'Coins', label"],
  ["{ icon: Percent, label", "{ icon: 'Percent', label"],
  ["{ icon: ShieldCheck, label", "{ icon: 'ShieldCheck', label"],
  ["  const { foreground } = brandTokens(card.providerColor, { lightText: true });\n", ''],
]);
viewAdd('app/products/$id.view.ts', { drop: ['foreground'] });
pageNames('borrower/products/[id]/page.tsx', { drop: ['facts', 'foreground'], add: ['facts: factsData'] });
rep(P + 'borrower/products/[id]/page.tsx', [
  [
    "} = await loadView('app', 'products/:id', props);",
    "} = await loadView('app', 'products/:id', props);\n  const facts = (factsData as { icon: keyof typeof FACT_ICONS; label: string; value: string }[]).map((f) => ({ ...f, icon: FACT_ICONS[f.icon] }));\n  const { foreground } = brandTokens(card.providerColor, { lightText: true });",
  ],
]);
edit(P + 'borrower/products/[id]/page.tsx', (t) =>
  t.replace(
    "import { loadView",
    "import { CalendarDays, Coins, Percent, ShieldCheck } from 'lucide-react';\nimport { brandTokens } from '@/features/lending/lib/brand';\n\nconst FACT_ICONS = { CalendarDays, Coins, Percent, ShieldCheck };\nimport { loadView",
  ),
);

// Borrower loan and application: colour and status chip on the page.
dropImport(V + 'app/loans/$id.view.ts', 'lib/brand');
dropImport(V + 'app/loans/$id.view.ts', 'status-badge');
rep(V + 'app/loans/$id.view.ts', [
  ["  const { foreground } = brandTokens(loan.provider.colorHex, { lightText: true });\n", ''],
  ["  const chip = v.status === 'ACTIVE' && v.daysPastDue > 0 ? 'Overdue' : statusLabel(v.status);\n", ''],
]);
viewAdd('app/loans/$id.view.ts', {
  drop: ['foreground', 'chip', 'session'],
  names: ['isTest', 'repaymentViews'],
  code: "  const isTest = Boolean(session.isTest);\n  const repaymentViews = Object.fromEntries(loan.repayments.map((r) => [r.id, buildRepaymentView(r)]));",
  imports: ["import { buildRepaymentView } from '#modules/lending/application/loan-view.js';"],
});
pageNames('borrower/loans/[id]/page.tsx', { drop: ['chip', 'foreground', 'session'], add: ['isTest', 'repaymentViews'] });
rep(P + 'borrower/loans/[id]/page.tsx', [
  [
    "} = await loadView('app', 'loans/:id', props);",
    "} = await loadView('app', 'loans/:id', props);\n  const { foreground } = brandTokens(loan.provider.colorHex, { lightText: true });\n  const chip = v.status === 'ACTIVE' && v.daysPastDue > 0 ? 'Overdue' : statusLabel(v.status);",
  ],
  ['isTest={Boolean(session.isTest)}', 'isTest={isTest}'],
  ['const rv = buildRepaymentView(r);', 'const rv = repaymentViews[r.id];'],
]);
dropImport(P + 'borrower/loans/[id]/page.tsx', 'lending/loan-view');
edit(P + 'borrower/loans/[id]/page.tsx', (t) => {
  let out = t;
  if (!out.includes("lib/brand'")) out = out.replace('import { loadView', "import { brandTokens } from '@/features/lending/lib/brand';\nimport { loadView");
  else if (!/import \{[^}]*brandTokens[^}]*\} from '@\/features\/lending\/lib\/brand'/.test(out))
    out = out.replace(/import \{ ([^}]*) \} from '@\/features\/lending\/lib\/brand';/, "import { $1, brandTokens } from '@/features/lending/lib/brand';");
  if (!/statusLabel[^\n]*status-badge/.test(out))
    out = out.replace('import { loadView', "import { statusLabel } from '@/features/lending/components/admin/status-badge';\nimport { loadView");
  return out;
});

dropImport(V + 'app/applications/$id.view.ts', 'lib/brand');
rep(V + 'app/applications/$id.view.ts', [["  const { foreground } = brandTokens(application.provider.colorHex, { lightText: true });\n", '']]);
viewAdd('app/applications/$id.view.ts', {
  drop: ['foreground'],
  names: ['missingText'],
  code: '  const missingText = describeOutstanding(missing);',
  imports: ["import { describeOutstanding } from '#modules/lending/application/borrower-documents.js';"],
});
pageNames('borrower/applications/[id]/page.tsx', { drop: ['foreground'], add: ['missingText'] });
rep(P + 'borrower/applications/[id]/page.tsx', [
  [
    "} = await loadView('app', 'applications/:id', props);",
    "} = await loadView('app', 'applications/:id', props);\n  const { foreground } = brandTokens(application.provider.colorHex, { lightText: true });",
  ],
  ['{describeOutstanding(missing)}', '{missingText}'],
]);
dropImport(P + 'borrower/applications/[id]/page.tsx', 'lending/borrower-documents');
edit(P + 'borrower/applications/[id]/page.tsx', (t) =>
  /brandTokens[^\n]*lib\/brand/.test(t)
    ? t
    : t.includes("lib/brand'")
      ? t.replace(/import \{ ([^}]*) \} from '@\/features\/lending\/lib\/brand';/, "import { $1, brandTokens } from '@/features/lending/lib/brand';")
      : t.replace('import { loadView', "import { brandTokens } from '@/features/lending/lib/brand';\nimport { loadView"),
);

// Borrower home: component types are inferred in the view.
dropImport(V + 'app/home.view.ts', 'home-client');
dropImport(V + 'app/home.view.ts', 'provider-rail');
rep(V + 'app/home.view.ts', [
  ['const loans: HomeLoan[] =', 'const loans ='],
  ['const rail: RailProvider[] =', 'const rail ='],
  ['const pending: PendingApplication[] =', 'const pending ='],
]);

// Customer lists: the header is markup, so it is built on the page.
edit(V + 'admin/products/eligibility-lists.view.ts', (t) =>
  t
    .replace(/^import \{ PageHeader \}[^\n]*\n/m, '')
    .replace(/  const header = \([\s\S]*?\n    \);\n/, ''),
);
viewAdd('admin/products/eligibility-lists.view.ts', { drop: ['header'] });
rep(P + 'admin/products/eligibility-lists/page.tsx', [
  [
    "  const __view = await loadView('admin', 'products/eligibility-lists', props);",
    `  const header = (
    <PageHeader
      title="Customer lists"
      breadcrumbs={[{ label: 'Products', href: '/admin/products' }, { label: 'Customer lists' }]}
      description="Upload a spreadsheet of eligible customers once, then choose it on any product. A product with a list lends only to the people on it."
    />
  );
  const __view = await loadView('admin', 'products/eligibility-lists', props);`,
  ],
]);
pageNames('admin/products/eligibility-lists/page.tsx', { drop: ['header'] });
edit(P + 'admin/products/eligibility-lists/page.tsx', (t) =>
  t.includes('page-header') ? t : t.replace('import { loadView', "import { PageHeader } from '@/features/lending/components/admin/page-header';\nimport { loadView"),
);

// Borrower layout: no children in the view.
rep(V + 'app/_layout.view.ts', [['export async function load({ children }: { children: React.ReactNode }) {', 'export async function load() {']]);

// ── Markup that called server modules ───────────────────────────────────────

viewAdd('admin/applications/$id.view.ts', {
  names: ['missingText'],
  code: '  const missingText = describeOutstanding(missing);',
  imports: ["import { describeOutstanding } from '#modules/lending/application/borrower-documents.js';"],
});
pageNames('admin/applications/[id]/page.tsx', { add: ['missingText'] });
rep(P + 'admin/applications/[id]/page.tsx', [['{describeOutstanding(missing)}', '{missingText}']]);
dropImport(P + 'admin/applications/[id]/page.tsx', 'lending/borrower-documents');

viewAdd('admin/approvals.view.ts', {
  names: ['decidableKinds'],
  code: '  const decidableKinds = Object.keys(CHANGE_HANDLERS).filter((kind) => canDecide(user, kind));',
  imports: ["import { canDecide, CHANGE_HANDLERS } from '#modules/lending/application/approvals.js';"],
});
pageNames('admin/approvals/page.tsx', { add: ['decidableKinds'] });
rep(P + 'admin/approvals/page.tsx', [['canDecide(user, summary.kind)', 'decidableKinds.includes(summary.kind)']]);
dropImport(P + 'admin/approvals/page.tsx', 'lib/approvals');

viewAdd('admin/approvals/$id.view.ts', {
  names: ['userCanDecide'],
  code: '  const userCanDecide = canDecide(user, view.kind);',
  imports: ["import { canDecide } from '#modules/lending/application/approvals.js';"],
});
pageNames('admin/approvals/[id]/page.tsx', { add: ['userCanDecide'] });
rep(P + 'admin/approvals/[id]/page.tsx', [['canDecide={canDecide(user, view.kind)}', 'canDecide={userCanDecide}']]);
dropImport(P + 'admin/approvals/[id]/page.tsx', 'lib/approvals');

viewAdd('admin/credit-scoring.view.ts', {
  names: ['bankSimulated', 'configColumns'],
  code: '  const bankSimulated = isCbsSimulated();\n  const configColumns = Object.fromEntries(configs.map((config) => [config.id, parseColumns(config.columns)]));',
  imports: [
    "import { isCbsSimulated } from '#modules/lending/infrastructure/dev-switches.js';",
    "import { parseColumns } from '#modules/lending/domain/data-provisioning.js';",
  ],
});
pageNames('admin/credit-scoring/page.tsx', { add: ['bankSimulated', 'configColumns'] });
rep(P + 'admin/credit-scoring/page.tsx', [
  ['bankSimulated={isCbsSimulated()}', 'bankSimulated={bankSimulated}'],
  ['const columns = parseColumns(config.columns);', 'const columns = configColumns[config.id];'],
]);
dropImport(P + 'admin/credit-scoring/page.tsx', 'lib/data-provisioning');
dropImport(P + 'admin/credit-scoring/page.tsx', 'lib/dev-switches');

viewAdd('admin/loans/$id.view.ts', {
  names: ['repaymentViews'],
  code: '  const repaymentViews = Object.fromEntries(loan.repayments.map((r) => [r.id, buildRepaymentView(r)]));',
  imports: ["import { buildRepaymentView } from '#modules/lending/application/loan-view.js';"],
});
pageNames('admin/loans/[id]/page.tsx', { add: ['repaymentViews'] });
rep(P + 'admin/loans/[id]/page.tsx', [
  ['function describeTerms(v: ReturnType<typeof buildLoanView>) {', 'function describeTerms(v: LoanView) {'],
  ['const v = buildRepaymentView(r);', 'const v = repaymentViews[r.id];'],
  [
    "import { buildLoanView, buildRepaymentView } from '@/features/lending/lib/lending/loan-view';",
    "import type { LoanView } from '@/features/lending/lib/view-types';",
  ],
]);

viewAdd('admin/notifications.view.ts', {
  names: ['smsConfigured'],
  code: '  const smsConfigured = isSmsConfigured();',
  imports: ["import { isSmsConfigured } from '#modules/lending/infrastructure/sms.js';"],
});
pageNames('admin/notifications/page.tsx', { add: ['smsConfigured'] });
rep(P + 'admin/notifications/page.tsx', [['!isSmsConfigured()', '!smsConfigured']]);
dropImport(P + 'admin/notifications/page.tsx', 'lib/sms');

viewAdd('admin/products/new.view.ts', {
  names: ['lists'],
  code: '  const lists = await listSummaries({ providerId: { in: providers.map((p) => p.id) } });',
  imports: ["import { listSummaries } from '#modules/lending/application/eligibility-lists.js';"],
});
pageNames('admin/products/new/page.tsx', { add: ['lists'] });
rep(P + 'admin/products/new/page.tsx', [['lists={await listSummaries({ providerId: { in: providers.map((p) => p.id) } })}', 'lists={lists}']]);
dropImport(P + 'admin/products/new/page.tsx', 'lending/eligibility-lists');

viewAdd('admin/products.view.ts', {
  names: ['cards'],
  code: '  const cards = Object.fromEntries(products.map((product) => [product.id, productCard(product)]));',
  imports: ["import { productCard } from '#modules/lending/application/product-view.js';"],
});
pageNames('admin/products/page.tsx', { add: ['cards'] });
rep(P + 'admin/products/page.tsx', [['const card = productCard(product);', 'const card = cards[product.id];']]);
dropImport(P + 'admin/products/page.tsx', 'lending/product-view');

viewAdd('admin/providers/$id.view.ts', {
  names: ['providerInitial'],
  code: '  const providerInitial = providerFormValues(provider);',
  imports: ["import { providerFormValues } from '#modules/lending/application/catalog.js';"],
});
pageNames('admin/providers/[id]/page.tsx', { add: ['providerInitial'] });
rep(P + 'admin/providers/[id]/page.tsx', [['initial={providerFormValues(provider)}', 'initial={providerInitial}']]);
dropImport(P + 'admin/providers/[id]/page.tsx', 'lending/catalog');

viewAdd('admin/reports/__AgingTab.view.ts', {
  names: ['nplByProvider'],
  code: '  const nplByProvider = Object.fromEntries(classRows.map((r) => [r.providerId, nplPrincipal(r)]));',
  imports: ["import { nplPrincipal } from '#modules/lending/application/reports.js';"],
});
pageNames('admin/reports/aging-tab.tsx', { add: ['nplByProvider'] });
rep(P + 'admin/reports/aging-tab.tsx', [['nplPrincipal(r)', 'nplByProvider[r.providerId]']]);
dropImport(P + 'admin/reports/aging-tab.tsx', 'lib/reports');

viewAdd('admin/settings.view.ts', {
  names: ['definitions', 'categories', 'categoryLabels'],
  code: '  const definitions = SETTING_DEFINITIONS;\n  const categories = SETTING_CATEGORIES;\n  const categoryLabels = CATEGORY_LABELS;',
  imports: ["import { CATEGORY_LABELS, SETTING_CATEGORIES, SETTING_DEFINITIONS } from '#modules/lending/application/settings.js';"],
});
pageNames('admin/settings/page.tsx', { add: ['definitions: SETTING_DEFINITIONS', 'categories: SETTING_CATEGORIES', 'categoryLabels: CATEGORY_LABELS'] });
dropImport(P + 'admin/settings/page.tsx', 'lib/settings');
edit(P + 'admin/settings/page.tsx', (t) =>
  t
    .replace('SETTING_DEFINITIONS.map((d) =>', '(SETTING_DEFINITIONS as SettingDefinition[]).map((d) =>')
    .replace('SETTING_CATEGORIES.map((category) =>', '(SETTING_CATEGORIES as SettingCategory[]).map((category) =>')
    .replace('label: CATEGORY_LABELS[category],', 'label: (CATEGORY_LABELS as Record<SettingCategory, string>)[category],')
    .replace('fields: SETTING_DEFINITIONS.filter(', 'fields: (SETTING_DEFINITIONS as SettingDefinition[]).filter(')
    .replace('import { loadView', "import type { SettingCategory, SettingDefinition } from '@/features/lending/lib/view-types';\nimport { loadView"),
);

viewAdd('app/profile.view.ts', {
  names: ['documentItems'],
  code: '  const documentItems = documents.map(borrowerView);',
  imports: ["import { borrowerView } from '#modules/lending/application/borrower-documents.js';"],
});
pageNames('borrower/profile/page.tsx', { add: ['documentItems'] });
rep(P + 'borrower/profile/page.tsx', [['items={documents.map(borrowerView)}', 'items={documentItems}']]);
dropImport(P + 'borrower/profile/page.tsx', 'lending/borrower-documents');

if (problems.length) console.log(`PROBLEMS:\n  ${problems.join('\n  ')}`);
else console.log('All fixes applied.');
