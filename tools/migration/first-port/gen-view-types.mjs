/**
 * Generates the frontend types of every lending view from the backend's own
 * types, so a page's markup is type-checked against what its view really sends.
 *
 *   node tools/migration/gen-view-types.mjs          (from SME-new/; rerun after changing a view)
 *
 * Reads backend/src/modules/lending/presentation/views/views.generated.ts, asks
 * the TypeScript checker for each loader's (awaited) return type and prints it
 * structurally into frontend/src/features/lending/api/view-data.generated.ts:
 * Prisma Decimals become `ViewDecimal`, Dates stay Dates (view-codec restores
 * both), named types are hoisted once.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve('.');
const backend = join(root, 'backend');
const require = createRequire(join(backend, 'package.json'));
const ts = require('typescript');

const parsed = ts.getParsedCommandLineOfConfigFile(join(backend, 'tsconfig.json'), {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: () => {},
});
const program = ts.createProgram(parsed.fileNames, { ...parsed.options, incremental: false });
const checker = program.getTypeChecker();
const tableFile = program.getSourceFile(
  join(backend, 'src/modules/lending/presentation/views/views.generated.ts').split('\\').join('/'),
);
if (!tableFile) throw new Error('views.generated.ts not in the program');

const F = ts.TypeFlags;
const aliases = new Map(); // type id → { name, text }
const usedNames = new Set();
let nesting = 0;

const isNamedObject = (type) => {
  const sym = type.aliasSymbol ?? type.getSymbol();
  if (!sym) return null;
  const name = sym.getName();
  if (!name || name.startsWith('__')) return null;
  return name;
};

function aliasName(base) {
  let name = `T${base.replace(/[^\w]/g, '')}`;
  let i = 2;
  while (usedNames.has(name)) name = `T${base.replace(/[^\w]/g, '')}${i++}`;
  usedNames.add(name);
  return name;
}

function printProps(type, node) {
  const parts = [];
  for (const prop of checker.getPropertiesOfType(type)) {
    const propType = checker.getTypeOfSymbolAtLocation(prop, node);
    if (propType.getCallSignatures().length && !(propType.flags & F.Union)) continue; // methods
    const optional = (prop.getFlags() & ts.SymbolFlags.Optional) !== 0;
    const key = /^[A-Za-z_$][\w$]*$/.test(prop.getName()) ? prop.getName() : JSON.stringify(prop.getName());
    parts.push(`${key}${optional ? '?' : ''}: ${print(propType, node)}`);
  }
  const stringIndex = checker.getIndexInfoOfType(type, ts.IndexKind.String);
  if (stringIndex) parts.push(`[key: string]: ${print(stringIndex.type, node)}`);
  const numberIndex = checker.getIndexInfoOfType(type, ts.IndexKind.Number);
  if (numberIndex && !stringIndex) parts.push(`[key: number]: ${print(numberIndex.type, node)}`);
  return `{ ${parts.join('; ')} }`;
}

function print(type, node) {
  if (nesting > 40) return 'unknown';
  nesting += 1;
  try {
    return printInner(type, node);
  } finally {
    nesting -= 1;
  }
}

function printInner(type, node) {
  const f = type.flags;
  if (f & F.Any) return 'any';
  if (f & F.Unknown) return 'unknown';
  if (f & F.Never) return 'never';
  if (f & F.Null) return 'null';
  if (f & (F.Undefined | F.Void)) return 'undefined';
  if (f & F.StringLiteral) return JSON.stringify(type.value);
  if (f & F.NumberLiteral) return String(type.value);
  if (f & F.BigIntLiteral) return 'bigint';
  if (f & F.BooleanLiteral) return checker.typeToString(type);
  if (f & F.String || f & F.TemplateLiteral) return 'string';
  if (f & F.Number) return 'number';
  if (f & F.Boolean) return 'boolean';
  if (f & F.BigInt) return 'bigint';
  if (f & F.EnumLiteral || f & F.Enum) return checker.typeToString(type);
  if (f & F.Union) {
    const members = type.types.map((t) => print(t, node));
    // `true | false` prints as two literals; fold back.
    const set = [...new Set(members)];
    if (set.includes('true') && set.includes('false')) {
      return [...set.filter((m) => m !== 'true' && m !== 'false'), 'boolean'].join(' | ');
    }
    return set.join(' | ');
  }
  if (f & F.Intersection) return type.types.map((t) => `(${print(t, node)})`).join(' & ');
  if (f & F.Object) {
    const name = isNamedObject(type);
    if (name === 'Date') return 'Date';
    if (name === 'Decimal') return 'ViewDecimal';
    if (checker.isArrayType(type)) {
      const [element] = checker.getTypeArguments(type);
      return `Array<${print(element, node)}>`;
    }
    if (checker.isTupleType(type)) {
      return `[${checker.getTypeArguments(type).map((t) => print(t, node)).join(', ')}]`;
    }
    if (name === 'Map') {
      const [, v] = checker.getTypeArguments(type);
      return `Record<string, ${print(v, node)}>`;
    }
    if (name === 'Set') {
      const [v] = checker.getTypeArguments(type);
      return `Array<${print(v, node)}>`;
    }
    if (type.getCallSignatures().length) return 'never';
    // Hoist named types (interfaces, aliases) once; they may be recursive.
    if (name && !['Object', 'Promise'].includes(name)) {
      const id = type.id;
      const known = aliases.get(id);
      if (known) return known.name;
      const entry = { name: aliasName(name), text: '' };
      aliases.set(id, entry);
      entry.text = printProps(type, node);
      return entry.name;
    }
    return printProps(type, node);
  }
  return 'unknown';
}

/** Members without `__early` get `__early?: undefined`, so `if (v.__early === 0)` narrows. */
function viewType(type, node) {
  const members = type.flags & F.Union ? type.types : [type];
  const hasEarly = members.some((m) => checker.getPropertyOfType(m, '__early'));
  if (!hasEarly) return print(type, node);
  return members
    .map((m) => (checker.getPropertyOfType(m, '__early') ? print(m, node) : `({ __early?: undefined } & ${print(m, node)})`))
    .join(' | ');
}

const entries = [];
const visit = (node) => {
  if (ts.isArrayLiteralExpression(node) && node.elements.length === 3 && node.elements.every((e) => ts.isStringLiteral(e) || ts.isIdentifier(e))) {
    const [area, key, loader] = node.elements;
    if (ts.isStringLiteral(area) && ts.isStringLiteral(key) && ts.isIdentifier(loader)) {
      const fnType = checker.getTypeAtLocation(loader);
      const signature = fnType.getCallSignatures()[0];
      if (signature) {
        let ret = checker.getReturnTypeOfSignature(signature);
        ret = checker.getAwaitedType(ret) ?? ret;
        entries.push({ key: `${area.text}:${key.text}`, text: viewType(ret, loader) });
      }
    }
  }
  ts.forEachChild(node, visit);
};
visit(tableFile);

const out = `// Generated by tools/migration/gen-view-types.mjs from the backend views. Do not edit by hand.
/* eslint-disable */
import type { ViewDecimal } from './view-codec';

/** "<area>:<view key>" → the data that view sends (after view-codec restores Dates and Decimals). */
export interface LendingViews {
${entries.map((e) => `  ${JSON.stringify(e.key)}: ${e.text};`).join('\n')}
}

${[...aliases.values()].map((a) => `type ${a.name} = ${a.text};`).join('\n')}
`;
const target = join(root, 'frontend/src/features/lending/api/view-data.generated.ts');
writeFileSync(target, out);
console.log(`${entries.length} views, ${aliases.size} named types → ${Math.round(out.length / 1024)} KB`);
