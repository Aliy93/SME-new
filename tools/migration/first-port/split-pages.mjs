/**
 * One-off: splits the SME-L server components into
 *
 *   • backend VIEWS  — the data loading of each async component (everything
 *     before its final `return`): backend/src/modules/lending/presentation/views/**.view.ts
 *   • frontend files — the markup, unchanged: frontend/src/features/lending/pages/**
 *
 * An async component (a page, the borrower layout, or a tab like
 * `<AccountsTab providerId=… />`) asks the backend for its view through
 * `loadView` and renders exactly what the server component rendered. In the
 * SME app both halves ran in one process with direct database access; in
 * AppCore the frontend never touches the database.
 *
 *   node tools/migration/split-pages.mjs <SME-L/src> <SME-new>
 *
 * Early returns of markup become `{ __early: n }` in the view and the same
 * markup in the page. Anything the script cannot split safely is listed as
 * MANUAL at the end.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import { MAP } from './lib-map.mjs';

const [, , smeArg, rootArg] = process.argv;
const smeSrc = resolve(smeArg);
const newRoot = resolve(rootArg);
const require = createRequire(join(newRoot, 'backend', 'package.json'));
const ts = require('typescript');

const appDir = join(smeSrc, 'app');
const backendViews = join(newRoot, 'backend/src/modules/lending/presentation/views');
const frontendPages = join(newRoot, 'frontend/src/features/lending/pages');
const frontendApp = join(newRoot, 'frontend/src/app');

/** Replaced by AppCore: sign-in, password change, users, roles, audit log. */
const SKIP_DIRS = [
  'api',
  'admin/login',
  'admin/change-password',
  'admin/users',
  'admin/access-control',
  'admin/audit-logs',
  'admin/no-access',
];
const SKIP_FILES = new Set(['admin/layout.tsx', 'layout.tsx', 'page.tsx']);

const manual = [];
const views = [];
const pageRoutes = [];
const frontendLibs = new Set();

function walk(dir, base = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) {
      if (SKIP_DIRS.includes(rel)) continue;
      out.push(...walk(full, rel));
    } else out.push(rel);
  }
  return out;
}

const frontendFileFor = (rel) => join(frontendPages, rel.replace(/^\(borrower\)\//, 'borrower/'));

/** The page route a file belongs to: area + key (`providers/:id`). */
function routeOf(rel) {
  const parts = posix
    .dirname(rel)
    .split('/')
    .filter((p) => p && p !== '.' && !/^\(.+\)$/.test(p));
  const area = parts[0] === 'admin' ? 'admin' : 'app';
  if (area === 'admin') parts.shift();
  return { area, key: parts.map((p) => p.replace(/^\[(.+)\]$/, ':$1')).join('/') };
}

const viewFileFor = (area, key) =>
  join(
    backendViews,
    area,
    `${key ? key.split('/').map((s) => s.replace(/^:/, '$').replace(/^~/, '__')).join('/') : 'index'}.view.ts`,
  );

// ── Syntax helpers ──────────────────────────────────────────────────────────

const parse = (name, text) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function identifiers(node, out = new Set()) {
  const visit = (n) => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName =
        p &&
        ((ts.isPropertyAccessExpression(p) && p.name === n) ||
          (ts.isPropertyAssignment(p) && p.name === n) ||
          (ts.isJsxAttribute(p) && p.name === n) ||
          (ts.isMethodDeclaration(p) && p.name === n) ||
          (ts.isPropertySignature(p) && p.name === n) ||
          (ts.isBindingElement(p) && p.propertyName === n));
      if (!isName) out.add(n.text);
    }
    if (ts.isShorthandPropertyAssignment(n)) out.add(n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}
const idsOfText = (text) => identifiers(parse('x.tsx', text));

function bindingNames(name, out = []) {
  if (ts.isIdentifier(name)) out.push(name.text);
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindingNames(el.name, out);
  return out;
}

function declaredNames(stmt) {
  if (ts.isVariableStatement(stmt))
    return stmt.declarationList.declarations.flatMap((d) => bindingNames(d.name));
  if (
    (ts.isFunctionDeclaration(stmt) ||
      ts.isClassDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt)) &&
    stmt.name
  )
    return [stmt.name.text];
  return [];
}

const isExported = (stmt) => stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (stmt) => stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
const isAsync = (stmt) => stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);

function isFunctionStatement(stmt) {
  if (ts.isFunctionDeclaration(stmt)) return true;
  if (!ts.isVariableStatement(stmt)) return false;
  return stmt.declarationList.declarations.every(
    (d) => d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)),
  );
}

function containsJsx(node) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxFragment(n) || ts.isJsxSelfClosingElement(n)) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** Top-level `return`s in these statements (outside nested functions). */
function earlyReturns(stmts) {
  const out = [];
  const visit = (n) => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  stmts.forEach(visit);
  return out;
}

/** Module-level declarations reachable from a set of names (transitively). */
function closure(moduleDecls, seed) {
  const keep = new Set();
  const queue = [...seed];
  while (queue.length) {
    const name = queue.pop();
    for (const decl of moduleDecls) {
      if (keep.has(decl) || !decl.names.includes(name)) continue;
      keep.add(decl);
      queue.push(...decl.ids);
    }
  }
  return moduleDecls.filter((d) => keep.has(d));
}

// ── Import rewriting ────────────────────────────────────────────────────────

const VIEW_CONTEXT = '#modules/lending/presentation/views/view-context.js';
const BACKEND_SPECIAL = {
  '@/lib/session': VIEW_CONTEXT,
  '@/lib/borrower-page': VIEW_CONTEXT,
  'next/navigation': VIEW_CONTEXT,
  'next/headers': VIEW_CONTEXT,
  '@/components/admin/product-form-values': '#modules/lending/domain/product-form-values.js',
};

function backendSpecifier(spec, rel) {
  if (BACKEND_SPECIAL[spec]) return BACKEND_SPECIAL[spec];
  if (spec === '@prisma/client') return '#generated/prisma/client.js';
  if (spec === 'zod') return 'zod/v3';
  if (spec.startsWith('@/lib/')) {
    const target = MAP[spec.slice(6)];
    if (target) return `#modules/lending/${target}.js`;
  }
  manual.push(`${rel}: backend view imports ${spec}`);
  return `${spec} /* FIXME(port) */`;
}

function frontendSpecifier(spec) {
  if (spec.startsWith('@/lib/')) {
    const key = spec.slice(6);
    frontendLibs.add(key);
    return `@/features/lending/lib/${key}`;
  }
  if (spec.startsWith('@/components/')) return `@/features/lending/components/${spec.slice(13)}`;
  if (spec.startsWith('@/hooks/')) return `@/features/lending/hooks/${spec.slice(8)}`;
  return spec;
}

/** Re-emits the imports, keeping only the names `text` uses, with paths mapped. */
function emitImports(imports, text, mapSpec, sf) {
  const used = idsOfText(text);
  const lines = [];
  for (const imp of imports) {
    const spec = imp.moduleSpecifier.text;
    const clause = imp.importClause;
    if (!clause) {
      lines.push(`import '${mapSpec(spec)}';`);
      continue;
    }
    const typeOnly = clause.isTypeOnly ? 'type ' : '';
    const parts = [];
    let defaultName = null;
    if (clause.name && used.has(clause.name.text)) defaultName = clause.name.text;
    if (clause.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) {
        if (used.has(clause.namedBindings.name.text)) parts.push(`* as ${clause.namedBindings.name.text}`);
      } else {
        const names = clause.namedBindings.elements
          .filter((e) => used.has(e.name.text))
          .map((e) => e.getText(sf));
        if (names.length) parts.push(`{ ${names.join(', ')} }`);
      }
    }
    if (!defaultName && parts.length === 0) continue;
    let what = [defaultName, ...parts].filter(Boolean).join(', ');
    if (spec === '@/lib/prisma' && defaultName) what = '{ prisma }';
    lines.push(`import ${typeOnly}${what} from '${mapSpec(spec)}';`);
  }
  return lines.join('\n');
}

const indent = (text, pad = '  ') => text.split('\n').join(`\n${pad}`);

// ── Splitting one async component ───────────────────────────────────────────

/**
 * Writes the backend view for `fn` and returns the frontend body that
 * replaces it (`{ … }` text), or null when the component needs no view.
 */
function splitComponent({ rel, sf, fn, imports, moduleDecls, area, key, kind }) {
  const stmts = fn.body.statements;
  const last = stmts[stmts.length - 1];
  if (!last || !ts.isReturnStatement(last)) {
    manual.push(`${rel} ${fn.name?.text}: last statement is not a return`);
    return null;
  }
  const loadStmts = stmts.slice(0, -1);
  if (loadStmts.length === 0) return null;

  // Early returns of markup → { __early: n } in the view.
  const early = earlyReturns(loadStmts).filter((r) => r.expression && containsJsx(r.expression));
  const earlyMarkup = early.map((r) => r.expression.getText(sf));

  const declared = new Map();
  loadStmts.forEach((s, i) => declaredNames(s).forEach((n) => declared.set(n, i)));
  const paramNames = fn.parameters.flatMap((p) => bindingNames(p.name));

  const movedIdx = new Set();
  const needed = new Set();
  const want = (names) => {
    for (const name of names) {
      if (!declared.has(name) || needed.has(name)) continue;
      const idx = declared.get(name);
      if (isFunctionStatement(loadStmts[idx])) {
        if (movedIdx.has(idx)) continue;
        movedIdx.add(idx);
        want(identifiers(loadStmts[idx]));
      } else needed.add(name);
    }
  };
  want(identifiers(last));
  for (const text of earlyMarkup) {
    const ids = idsOfText(text);
    if ([...ids].some((n) => declared.has(n))) manual.push(`${rel} ${fn.name?.text}: early markup reads loaded values`);
  }
  if (kind === 'page' && paramNames.some((p) => identifiers(last).has(p))) {
    manual.push(`${rel}: markup reads a page prop`);
  }

  // Backend statements, with early markup replaced by a marker.
  const replaceEarly = (text) => {
    let out = text;
    early.forEach((r, n) => {
      out = out.replace(r.getText(sf), `return { __early: ${n} };`);
    });
    return out;
  };
  const backendStmts = loadStmts.filter((s, i) => {
    if (!movedIdx.has(i)) return true;
    const names = declaredNames(s);
    return loadStmts.some((o, j) => j !== i && !movedIdx.has(j) && names.some((n) => identifiers(o).has(n)));
  });
  const backendBody = backendStmts.map((s) => replaceEarly(s.getText(sf))).join('\n');
  const backendModule = closure(
    moduleDecls.filter((d) => !d.component && !/^export const (metadata|dynamic|revalidate)\b/.test(d.text)),
    idsOfText(`${fn.parameters.map((p) => p.getText(sf)).join(',')}\n${backendBody}`),
  );
  const params = fn.parameters.map((p) => p.getText(sf)).join(', ');
  const returned = [...needed].sort();
  const core = [
    ...backendModule.map((d) => d.text.replace(/^export (default )?/, '')),
    '',
    `/** Data for ${rel}${kind === 'sub' ? ` › ${fn.name.text}` : ''} (the server component's data loading). */`,
    `export async function load(${params}) {`,
    `  ${indent(backendBody)}`,
    `  return { ${returned.join(', ')} };`,
    '}',
  ].join('\n');
  const viewFile = viewFileFor(area, key);
  mkdirSync(dirname(viewFile), { recursive: true });
  writeFileSync(viewFile, `${emitImports(imports, core, (s) => backendSpecifier(s, rel), sf)}\n\n${core}\n`);
  views.push({ area, key, file: viewFile });

  // Frontend body.
  const moved = loadStmts.filter((_, i) => movedIdx.has(i)).map((s) => s.getText(sf));
  let input;
  if (kind === 'page') input = 'props';
  else if (kind === 'layout') input = '{}';
  else input = `{ props: { ${paramNames.join(', ')} } }`;
  const call = `loadView('${area}', '${key}', ${input})`;
  const lines = [];
  if (earlyMarkup.length) {
    lines.push(`const __view = await ${call};`);
    earlyMarkup.forEach((m, n) => lines.push(`if (__view.__early === ${n}) return ${m};`));
    if (returned.length) lines.push(`const { ${returned.join(', ')} } = __view;`);
  } else if (returned.length) lines.push(`const { ${returned.join(', ')} } = await ${call};`);
  else lines.push(`await ${call};`);
  lines.push(...moved, last.getText(sf));
  return `{\n  ${indent(lines.join('\n'))}\n}`;
}

function isComponent(stmt) {
  if (!ts.isFunctionDeclaration(stmt) || !stmt.body || !isAsync(stmt)) return false;
  const stmts = stmt.body.statements;
  const last = stmts[stmts.length - 1];
  return Boolean(last && ts.isReturnStatement(last) && last.expression && containsJsx(last.expression));
}

function processFile(rel) {
  const source = readFileSync(join(appDir, rel), 'utf8').split('\r\n').join('\n');
  const sf = parse(rel, source);
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const isPage = rel.endsWith('/page.tsx') || rel === 'connect/page.tsx';
  const isLayout = rel === '(borrower)/layout.tsx';
  const route = routeOf(rel);
  const components = sf.statements.filter(isComponent);

  const moduleDecls = sf.statements
    .filter((s) => !ts.isImportDeclaration(s))
    .map((s) => ({
      stmt: s,
      names: declaredNames(s),
      ids: [...identifiers(s)],
      text: s.getText(sf),
      component: components.includes(s),
    }));

  // Replace each component's body (from the end, so offsets stay valid).
  const edits = [];
  for (const fn of components) {
    const main = isDefault(fn) && (isPage || isLayout);
    const kind = main ? (isLayout ? 'layout' : 'page') : 'sub';
    const key = main
      ? isLayout
        ? '_layout'
        : route.key
      : `${route.key ? `${route.key}/` : ''}~${fn.name.text}`;
    const body = splitComponent({ rel, sf, fn, imports, moduleDecls, area: route.area, key, kind });
    if (!body) continue;
    let signature = null;
    if (kind === 'page') signature = `(props: LendingPageProps)`;
    edits.push({ fn, body, signature });
    if (kind === 'page') pageRoutes.push({ ...route, rel });
  }

  let out = source;
  for (const { fn, body, signature } of edits.sort((a, b) => b.fn.body.getStart(sf) - a.fn.body.getStart(sf))) {
    out = out.slice(0, fn.body.getStart(sf)) + body + out.slice(fn.body.getEnd());
    if (signature) {
      const open = fn.parameters.pos;
      const close = fn.parameters.end;
      // Parameter list lives between "(" and ")": replace including the parens.
      const start = out.lastIndexOf('(', open);
      const end = out.indexOf(')', close);
      out = `${out.slice(0, start)}${signature}${out.slice(end + 1)}`;
    }
  }
  if (edits.length) {
    out = out.replace(/^export const (dynamic|revalidate) = [^\n]+\n/gm, '');
    const needsProps = edits.some((e) => e.signature);
    out = `${out.trimEnd()}\n`;
    // Re-derive imports against the new text and append loadView.
    const nsf = parse(rel, out);
    const nImports = nsf.statements.filter(ts.isImportDeclaration);
    const bodyText = out.slice(nImports.length ? nImports[nImports.length - 1].getEnd() : 0);
    // Drop module declarations nothing on the frontend reads any more (keep exports).
    const nDecls = nsf.statements
      .filter((s) => !ts.isImportDeclaration(s))
      .map((s) => ({ stmt: s, names: declaredNames(s), ids: [...identifiers(s)], text: s.getText(nsf) }));
    const roots = new Set();
    for (const d of nDecls) {
      if (isExported(d.stmt) || d.names.length === 0) d.ids.forEach((id) => roots.add(id)), d.names.forEach((n) => roots.add(n));
    }
    const keep = new Set(closure(nDecls, roots).map((d) => d.stmt));
    let pruned = bodyText;
    for (const d of nDecls) {
      if (d.names.length && !isExported(d.stmt) && !keep.has(d.stmt)) pruned = pruned.replace(d.text, '');
    }
    pruned = pruned.replace(/\n{3,}/g, '\n\n');
    const head = emitImports(nImports, pruned, frontendSpecifier, nsf);
    const directive = /^\s*['"]use client['"]/.test(source) ? "'use client';\n\n" : '';
    out = `${directive}${head}\nimport { loadView${needsProps ? ', type LendingPageProps' : ''} } from '@/features/lending/api/views';\n${pruned.startsWith('\n') ? '' : '\n'}${pruned}`;
  } else {
    // Nothing to split: copy with mapped imports.
    for (const imp of imports) {
      const spec = imp.moduleSpecifier.text;
      const mapped = frontendSpecifier(spec);
      if (mapped !== spec) out = out.replace(`'${spec}'`, `'${mapped}'`);
    }
  }
  if (/from '@\/features\/lending\/lib\/(prisma|session|api|settings|reports)'/.test(out)) {
    manual.push(`${rel}: frontend still imports server code`);
  }
  const target = frontendFileFor(rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, out);
}

// ── Run ─────────────────────────────────────────────────────────────────────

for (const rel of walk(appDir)) {
  if (SKIP_FILES.has(rel) || !/\.tsx?$/.test(rel)) continue;
  processFile(rel);
}

const rows = views
  .sort((a, b) => `${a.area}/${a.key}`.localeCompare(`${b.area}/${b.key}`))
  .map((v, i) => ({
    import: `import { load as v${i} } from './${posix.relative(backendViews.split('\\').join('/'), v.file.split('\\').join('/')).replace(/\.ts$/, '.js')}';`,
    row: `  ['${v.area}', '${v.key}', v${i}],`,
  }));
writeFileSync(
  join(backendViews, 'views.generated.ts'),
  `// Generated by tools/migration/split-pages.mjs. Do not edit by hand.
import type { ViewLoader } from './view-context.js';
${rows.map((r) => r.import).join('\n')}

/**
 * [area, view key, loader]. The key mirrors the page path (":id" for a
 * parameter); "~Name" is an async component on that page.
 */
export const VIEW_ROUTES = [
${rows.map((r) => r.row).join('\n')}
] as unknown as ReadonlyArray<readonly ['admin' | 'app', string, ViewLoader]>;
`,
);

// Thin route files in the app directory.
for (const { area, key, rel } of pageRoutes) {
  const route = key.split('/').map((s) => (s.startsWith(':') ? `[${s.slice(1)}]` : s)).join('/');
  const feature = posix.dirname(rel.replace(/^\(borrower\)\//, 'borrower/'));
  let urlDir;
  if (area === 'admin') urlDir = join(frontendApp, '(app)', 'admin', route);
  else if (route === 'connect') urlDir = join(frontendApp, 'connect');
  else urlDir = join(frontendApp, '(borrower)', route === 'profile' ? 'me' : route); // AppCore owns /profile
  const pageModule = `@/features/lending/pages/${feature}/page`;
  const hasMetadata = readFileSync(join(frontendPages, feature, 'page.tsx'), 'utf8').includes('export const metadata');
  mkdirSync(urlDir, { recursive: true });
  writeFileSync(
    join(urlDir, 'page.tsx'),
    `${hasMetadata ? `export { metadata } from '${pageModule}';\n` : ''}export { default } from '${pageModule}';\n`,
  );
}

writeFileSync(join(newRoot, 'tools/migration/frontend-libs.json'), JSON.stringify([...frontendLibs].sort(), null, 2));
console.log(`Split ${views.length} views (${pageRoutes.length} pages).`);
console.log(`Frontend uses lib: ${[...frontendLibs].sort().join(', ')}`);
if (manual.length) console.log(`MANUAL:\n  ${[...new Set(manual)].join('\n  ')}`);
