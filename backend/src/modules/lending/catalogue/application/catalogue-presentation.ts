import type { ApprovalDisplay } from '#core/application/ports/approval.port.js';
import { DOCUMENT_KINDS, type DocumentKind } from '#modules/lending/domain/document-kinds.js';
import {
  cycleRangeLabel,
  LOAN_CYCLE_METRIC_LABELS,
  type LoanCycleConfig,
} from '#modules/lending/domain/scoring.js';
import type { ScoringField } from '#modules/lending/domain/scoring-fields.js';
import {
  asText,
  long,
  text,
  yesNo,
  type DisplayContext,
  type FieldSpec,
  type Values,
} from '#modules/lending/kernel/application/approval-display.js';
import { describeFee, describeInterest } from './products.use-cases.js';

/** How each kind of catalogue record reads on the review screen. */

export const PRODUCT_STATUS_TEXT: Record<string, string> = {
  ACTIVE: 'Active — accepting applications',
  INACTIVE: 'Inactive — no new applications',
  DRAFT: 'Draft',
};

export function kindLabel(kind: unknown): string {
  return DOCUMENT_KINDS[asText(kind) as DocumentKind]?.label ?? (asText(kind) || '—');
}

function describePenalty(rule: Values, ctx: DisplayContext): string {
  const range = !rule.toDay
    ? `from day ${asText(rule.fromDay)}`
    : asText(rule.toDay) === asText(rule.fromDay)
      ? `on day ${asText(rule.fromDay)}`
      : `days ${asText(rule.fromDay)}–${asText(rule.toDay)}`;
  const amount =
    rule.type === 'FIXED'
      ? ctx.money(rule.value)
      : `${Number(rule.value)}% of the overdue ${rule.type === 'PERCENT_PRINCIPAL' ? 'amount' : 'amount and unpaid penalty'}`;
  return `${amount} ${rule.frequency === 'ONCE' ? 'once' : 'per day'} (${range} late)`;
}

function cycleTable(config: LoanCycleConfig | null): ApprovalDisplay {
  if (!config?.enabled) return text('', { empty: 'Off — every borrower can take their full tier amount' });
  const grades = [...config.grades].sort((a, b) => b.minScore - a.minScore);
  return {
    type: 'table',
    columns: ['Grade', 'From score', ...config.cycles.map((_, i) => `${cycleRangeLabel(config.cycles, i)} loans`)],
    rows: grades.map((g) => [g.label, String(g.minScore), ...g.percents.map((p) => `${p}%`)]),
  };
}

function cycleRule(config: LoanCycleConfig | null): ApprovalDisplay {
  if (!config?.enabled) return text('', { empty: 'Off' });
  return text(
    `Moves up for each ${LOAN_CYCLE_METRIC_LABELS[config.metric].toLowerCase().replace(/^loans/, 'loan')}${config.lateSetsBack ? '; each late repayment moves back one cycle' : ''}`,
  );
}

export const PROVIDER_FIELDS: FieldSpec[] = [
  { label: 'Name', show: (r) => text(r.name) },
  { label: 'Code', show: (r) => text(r.code, { mono: true }) },
  {
    label: 'Status',
    show: (r) => text(r.status === 'INACTIVE' ? 'Inactive — no new loans' : 'Active — lending'),
  },
  {
    label: 'Icon',
    show: (r) => ({ type: 'icon', icon: asText(r.icon), color: asText(r.colorHex) || '#E0A70B' }),
  },
  { label: 'Brand colour', show: (r) => ({ type: 'color', hex: asText(r.colorHex) }) },
  { label: 'Funding account', show: (r) => text(r.fundingAccountNo, { mono: true }) },
  {
    label: 'Collection account',
    show: (r) =>
      text(r.collectionAccountNo, { mono: true, empty: 'None — repayments go to the platform account' }),
  },
  { label: 'Non-performing after', show: (r) => text(`${asText(r.nplThresholdDays)} days past due`) },
  { label: 'Display order', show: (r) => text(r.displayOrder) },
];

export interface DocTypeLabel {
  name: string;
  kind: string;
  status: string;
}

export function productFields(
  lists: Map<string, string>,
  providers: Map<string, string>,
  docTypes: Map<string, DocTypeLabel>,
  includeProvider: boolean,
): FieldSpec[] {
  return [
    ...(includeProvider
      ? [{ label: 'Provider', show: (r: Values) => text(providers.get(asText(r.providerId)) ?? r.providerId) }]
      : []),
    { label: 'Name', show: (r) => text(r.name) },
    { label: 'Code', show: (r) => text(r.code, { mono: true }) },
    { label: 'Description', show: (r) => long(r.description) },
    { label: 'Minimum amount', show: (r, ctx) => text(ctx.money(r.minAmount)) },
    { label: 'Maximum amount', show: (r, ctx) => text(ctx.money(r.maxAmount)) },
    { label: 'Term', show: (r) => text(`${asText(r.durationDays)} days`) },
    {
      label: 'Repayment',
      show: (r) =>
        text(
          Number(r.installmentCount) > 1
            ? `${asText(r.installmentCount)} installments`
            : 'One repayment at maturity',
        ),
    },
    {
      label: 'Service fee',
      show: (r) => text(describeFee(asText(r.serviceFeeType), asText(r.serviceFeeValue))),
    },
    {
      label: 'Interest',
      show: (r) =>
        text(describeInterest(asText(r.interestType), asText(r.interestValue), asText(r.interestBasis))),
    },
    {
      label: 'Interest after maturity',
      show: (r) => yesNo(r.accrueInterestAfterMaturity, 'Keeps accruing', 'Stops at maturity'),
    },
    {
      label: 'Late penalties',
      show: (r, ctx) => {
        const rules = Array.isArray(r.penaltyRules) ? (r.penaltyRules as Values[]) : [];
        return rules.length
          ? { type: 'list', items: rules.map((rule) => describePenalty(rule, ctx)) }
          : text('', { empty: 'None' });
      },
    },
    {
      label: 'Uses credit score',
      show: (r) =>
        yesNo(r.requiresScoring, 'Yes — the amount tier caps each borrower', 'No — the product maximum applies'),
    },
    {
      label: 'Loan officer review',
      show: (r) =>
        yesNo(r.requiresReview, 'Every application is reviewed', 'Eligible applications disburse at once'),
    },
    {
      label: 'Alongside other loans',
      show: (r) => yesNo(r.allowConcurrentLoans, 'Allowed', 'Not allowed'),
    },
    {
      label: 'Provider documents asked for',
      show: (r) => {
        const ids = Array.isArray(r.documentTypeIds) ? (r.documentTypeIds as string[]) : [];
        return ids.length
          ? {
              type: 'table',
              columns: ['Document', 'Borrower provides'],
              rows: ids.map((id) => {
                const doc = docTypes.get(id);
                return doc
                  ? [`${doc.name}${doc.status === 'ACTIVE' ? '' : ' (inactive)'}`, kindLabel(doc.kind)]
                  : ['A document type that no longer exists', '—'];
              }),
            }
          : text('', { empty: "None — only the bank's documents" });
      },
    },
    {
      label: 'Who can take it',
      show: (r) =>
        r.eligibilityListId
          ? text(`Only customers on ${lists.get(asText(r.eligibilityListId)) ?? 'a list that no longer exists'}`)
          : text('Any borrower who qualifies'),
    },
    {
      label: 'Data conditions',
      show: (r) => {
        const entries = Object.entries((r.eligibilityFilter ?? {}) as Record<string, string>);
        return entries.length
          ? { type: 'list', items: entries.map(([field, values]) => `${field}: ${values}`) }
          : text('', { empty: 'None' });
      },
    },
    { label: 'Loan cycles', show: (r) => cycleTable((r.cycleConfig as LoanCycleConfig | null) ?? null) },
    { label: 'Cycle rule', show: (r) => cycleRule((r.cycleConfig as LoanCycleConfig | null) ?? null) },
  ];
}

export const DOCUMENT_TYPE_FIELDS: FieldSpec[] = [
  { label: 'Name', show: (r) => text(r.name) },
  { label: 'Description shown to borrowers', show: (r) => long(r.description) },
  {
    label: 'Expiry date',
    show: (r) => yesNo(r.requiresExpiry, 'Borrower gives it; expired documents stop counting', 'Not asked'),
  },
  {
    label: 'Asked by',
    show: (r, ctx) =>
      r.askAboveAmount === null || r.askAboveAmount === undefined || r.askAboveAmount === ''
        ? text('Every product')
        : text(`Only products lending more than ${ctx.money(r.askAboveAmount)}`),
  },
  {
    label: 'Status',
    show: (r) => text(r.status === 'INACTIVE' ? 'Inactive — no longer asked for' : 'Active'),
  },
  { label: 'Display order', show: (r) => text(r.sortOrder ?? 0) },
];

export const TAX_FIELDS: FieldSpec[] = [
  { label: 'Name', show: (r) => text(r.name) },
  { label: 'Rate', show: (r) => text(`${Number(r.ratePercent)}%`) },
  {
    label: 'Charged on',
    show: (r) =>
      text(
        [
          (r.appliesToFee === true || r.appliesToFee === 'true') && 'service fees',
          (r.appliesToInterest === true || r.appliesToInterest === 'true') && 'interest',
          (r.appliesToPenalty === true || r.appliesToPenalty === 'true') && 'penalties',
        ]
          .filter(Boolean)
          .join(', '),
      ),
  },
  { label: 'Status', show: (r) => text(r.status === 'INACTIVE' ? 'Inactive' : 'Active') },
];

export function tiersTable(tiers: unknown, ctx: DisplayContext): ApprovalDisplay {
  const rows = (Array.isArray(tiers) ? (tiers as Values[]) : [])
    .slice()
    .sort((a, b) => Number(a.minScore) - Number(b.minScore));
  return rows.length
    ? {
        type: 'table',
        columns: ['Score from', 'Score to', 'Maximum amount'],
        rows: rows.map((t) => [asText(t.minScore), asText(t.maxScore), ctx.money(t.maxAmount)]),
      }
    : text('', { empty: 'No tiers — nobody qualifies' });
}

const OPERATOR_WORDS: Record<string, string> = {
  '>=': 'at least',
  '>': 'more than',
  '<=': 'at most',
  '<': 'less than',
  '==': 'is',
  '!=': 'is not',
  in: 'is one of',
  between: 'between',
};

export function parameterList(parameter: Values | undefined, field: ScoringField | undefined): ApprovalDisplay {
  if (!parameter) return text('', { empty: 'Not scored' });
  const unit = field?.unit && field.unit !== 'of 6' ? ` ${field.unit}` : '';
  const rules = (Array.isArray(parameter.rules) ? (parameter.rules as Values[]) : [])
    .slice()
    .sort((a, b) => Number(b.score) - Number(a.score));
  return {
    type: 'list',
    items: [
      `Up to ${asText(parameter.weight)} points`,
      ...rules.map((rule) => {
        // Numbers read with separators: 150,000 rather than 150000.
        const number = (v: string) =>
          field?.type === 'number' && /^-?\d+(\.\d+)?$/.test(v.trim())
            ? Number(v).toLocaleString('en-US')
            : v.trim();
        const parts = asText(rule.value).split(/,|\.\./).map(number);
        const condition =
          rule.operator === 'between'
            ? `between ${parts.join(' and ')}`
            : `${OPERATOR_WORDS[asText(rule.operator)] ?? asText(rule.operator)} ${parts.join(', ')}`;
        return `${condition}${unit} → ${asText(rule.score)} points`;
      }),
    ],
  };
}
