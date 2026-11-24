/**
 * One-off: brings the SME-L UI into the AppCore frontend as the `lending` feature.
 *
 *   node tools/migration/port-frontend.mjs <SME-L/src> <SME-new>
 *
 *   components/**  → frontend/src/features/lending/components/**
 *   hooks/**       → frontend/src/features/lending/hooks/**
 *   lib (pure)     → frontend/src/features/lending/lib/**   (only what the UI imports, transitively)
 *
 * and, over every lending frontend file (including the pages split-pages.mjs wrote):
 *
 *   • imports point at the feature;
 *   • types the UI took from server modules come from lib/view-types;
 *   • colour tokens follow AppCore's theme (SME's `secondary` grey is AppCore's
 *     `surface-muted`; `card`/`popover` → `surface`; `destructive` → `danger`;
 *     `accent` hover → `hover`); `hsl(var(--x))` → `var(--x)` (AppCore tokens are hex);
 *   • browser `fetch` to the BFF goes through `lendingFetch` (adds the CSRF token);
 *   • the borrower profile link is /me (AppCore owns /profile).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

const [, , smeArg, rootArg] = process.argv;
const sme = resolve(smeArg);
const root = resolve(rootArg);
const feature = join(root, 'frontend/src/features/lending');

/** Replaced by AppCore (shell, users, roles, audit log). */
const SKIP_COMPONENTS = new Set([
  'admin/admin-shell.tsx',
  'admin/role-builder.tsx',
  'admin/users-manager.tsx',
  'admin/audit-details.tsx',
]);
/** Server modules the UI imports only for types. */
const TYPE_MODULES = new Set(['lending/loan-view', 'lending/provider-credit', 'approval-view', 'settings']);
/** Modules that must never reach the frontend. */
const SERVER_ONLY = /from '(?:@\/lib\/|\.{1,2}\/)(?:[\w/-]*\/)?(prisma|db-lock|session|audit-log|numbering|notifications|settings|sms)'/;

function walk(dir, base = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const rel = base ? `${base}/${name}` : name;
    return statSync(join(dir, name)).isDirectory() ? walk(join(dir, name), rel) : [rel];
  });
}

const libsWanted = new Set();

function mapImports(text, fromLib = null) {
  return text.replace(/(from\s+|import\s+|import\()'([^']+)'/g, (match, lead, spec) => {
    let key = null;
    if (spec.startsWith('@/lib/')) key = spec.slice(6);
    else if (fromLib !== null && spec.startsWith('.')) key = posix.normalize(posix.join(posix.dirname(fromLib), spec));
    if (key !== null) {
      key = key.replace(/\.tsx?$/, '');
      if (TYPE_MODULES.has(key)) return `${lead}'@/features/lending/lib/view-types'`;
      libsWanted.add(key);
      return `${lead}'@/features/lending/lib/${key}'`;
    }
    if (spec.startsWith('@/components/')) return `${lead}'@/features/lending/components/${spec.slice(13)}'`;
    if (spec.startsWith('@/hooks/')) return `${lead}'@/features/lending/hooks/${spec.slice(8)}'`;
    if (spec === 'zod') return `${lead}'zod/v3'`;
    return match;
  });
}

const TOKEN_PREFIX = '(bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder|decoration|shadow)';
function mapTokens(text) {
  const rules = [
    [`${TOKEN_PREFIX}-secondary-foreground`, '$1-foreground'],
    [`${TOKEN_PREFIX}-secondary(?=[\\s/'"\`\\]:)]|$)`, '$1-surface-muted'],
    [`${TOKEN_PREFIX}-card-foreground`, '$1-foreground'],
    [`${TOKEN_PREFIX}-card(?=[\\s/'"\`\\]:)]|$)`, '$1-surface'],
    [`${TOKEN_PREFIX}-popover-foreground`, '$1-foreground'],
    [`${TOKEN_PREFIX}-popover(?=[\\s/'"\`\\]:)]|$)`, '$1-surface'],
    [`${TOKEN_PREFIX}-accent-foreground`, '$1-foreground'],
    ['\\bbg-accent(?=[\\s/\'"`\\]:)]|$)', 'bg-hover'],
    ['\\btext-accent(?=[\\s/\'"`\\]:)]|$)', 'text-info'],
    [`${TOKEN_PREFIX}-destructive-foreground`, '$1-danger-foreground'],
    [`${TOKEN_PREFIX}-destructive(?=[\\s/'"\`\\]:)]|$)`, '$1-danger'],
  ];
  let out = text;
  for (const [pattern, to] of rules) out = out.replace(new RegExp(`(?<![\\w-])${pattern}`, 'gm'), to);
  // AppCore colour tokens are hex: hsl(var(--x)) → var(--x), with alpha via color-mix.
  const NAMES = { primary: 'brand-primary', secondary: 'brand-secondary', destructive: 'danger', card: 'surface', accent: 'info' };
  out = out.replace(/hsl\(var\(--([\w-]+)\)\s*\/\s*([\d.]+)\)/g, (_m, name, alpha) => {
    const v = NAMES[name] ?? name;
    return `color-mix(in srgb, var(--${v}) ${Math.round(Number(alpha) * 100)}%, transparent)`;
  });
  out = out.replace(/hsl\(var\(--([\w-]+)\)\)/g, (_m, name) => `var(--${NAMES[name] ?? name})`);
  return out;
}

function mapFetch(text) {
  if (!/\bfetch\(\s*[`'"]?\/api\/|\bfetch\(\s*(url|endpoint|path)\b/.test(text) && !/\bawait fetch\(/.test(text)) return text;
  let out = text.replace(/\bfetch\(/g, 'lendingFetch(');
  if (!out.includes("from '@/features/lending/api/client'")) {
    const lastImport = [...out.matchAll(/^import [^;]+;\n/gm)].pop();
    const at = lastImport ? lastImport.index + lastImport[0].length : 0;
    out = `${out.slice(0, at)}import { lendingFetch } from '@/features/lending/api/client';\n${out.slice(at)}`;
  }
  return out;
}

const mapBorrowerLinks = (text) => text.replace(/(["'`])\/profile(["'`?#])/g, '$1/me$2');

function transform(text, { fromLib = null, borrower = false } = {}) {
  let out = mapImports(text.split('\r\n').join('\n'), fromLib);
  out = mapTokens(out);
  if (fromLib === null) out = mapFetch(out);
  if (borrower) out = mapBorrowerLinks(out);
  return out;
}

function write(target, text) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

const problems = [];

// Components and hooks.
for (const rel of walk(join(sme, 'components'))) {
  if (SKIP_COMPONENTS.has(rel)) continue;
  const text = readFileSync(join(sme, 'components', rel), 'utf8');
  write(join(feature, 'components', rel), transform(text, { borrower: rel.startsWith('borrower/') }));
}
for (const rel of walk(join(sme, 'hooks'))) {
  write(join(feature, 'hooks', rel), transform(readFileSync(join(sme, 'hooks', rel), 'utf8')));
}

// Pages written by split-pages.mjs: same token, fetch and import rules, in place.
for (const rel of walk(join(feature, 'pages'))) {
  const file = join(feature, 'pages', rel);
  write(file, transform(readFileSync(file, 'utf8'), { borrower: rel.startsWith('borrower/') }));
  // Pages already imported '@/features/lending/lib/…'; record those libs too.
  for (const m of readFileSync(file, 'utf8').matchAll(/'@\/features\/lending\/lib\/([^']+)'/g)) {
    if (m[1] !== 'view-types') libsWanted.add(m[1]);
  }
}
for (const rel of walk(join(feature, 'components'))) {
  for (const m of readFileSync(join(feature, 'components', rel), 'utf8').matchAll(/'@\/features\/lending\/lib\/([^']+)'/g)) {
    if (m[1] !== 'view-types') libsWanted.add(m[1]);
  }
}

// Pure lib modules, transitively.
const done = new Set();
const queue = [...libsWanted];
while (queue.length) {
  const key = queue.pop();
  if (done.has(key) || TYPE_MODULES.has(key)) continue;
  done.add(key);
  const file = join(sme, 'lib', `${key}.ts`);
  if (!existsSync(file)) {
    problems.push(`lib not found: ${key}`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  if (SERVER_ONLY.test(text)) problems.push(`server module needed by the UI: ${key}`);
  const before = libsWanted.size;
  const out = transform(text, { fromLib: `${key}.ts` });
  write(join(feature, 'lib', `${key}.ts`), out);
  if (libsWanted.size !== before) for (const k of libsWanted) if (!done.has(k)) queue.push(k);
}

console.log(`Frontend lib: ${[...done].sort().join(', ')}`);
if (problems.length) console.log(`PROBLEMS:\n  ${problems.join('\n  ')}`);
