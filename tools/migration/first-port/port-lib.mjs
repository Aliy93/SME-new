/**
 * One-off: copies SME-L `src/lib/**` into the lending module of the AppCore
 * backend and rewrites the imports (ESM `.js` specifiers, `#modules/...`
 * aliases, generated Prisma client, zod v3 compatibility entry).
 *
 *   node tools/migration/port-lib.mjs <SME-L/src/lib> <backend/src/modules/lending> [--force]
 *
 * Files that already exist in the target are left alone unless --force is
 * given, so hand-written replacements (db.ts, audit-log.ts, …) survive a rerun.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const [, , libDir, targetDir, flag] = process.argv;
const force = flag === '--force';

import { MAP } from './lib-map.mjs';

/** Written by hand in the target; never copied. */
const HAND_WRITTEN = new Set([
  'prisma',
  'db-lock',
  'numbering',
  'audit-log',
  'errors',
  'session',
  'api',
  'request-context',
  'csv-response',
]);

/** Tests that exercise code which AppCore replaced (staff sessions, proxy, headers). */
const SKIPPED_TESTS = new Set(['security', 'platform', 'temp-password']);

function resolveSpecifier(fromLibFile, spec) {
  let key;
  if (spec.startsWith('@/lib/')) key = spec.slice('@/lib/'.length);
  else if (spec.startsWith('.')) key = posix.normalize(posix.join(posix.dirname(fromLibFile), spec));
  else return null;
  return key.replace(/\.ts$/, '');
}

function rewrite(content, fromLibFile, toFile) {
  const toDir = posix.dirname(toFile);
  let out = content.split('\r\n').join('\n');

  out = out.replace(/import prisma from '(?:@\/lib\/prisma|\.{1,2}\/(?:\.\.\/)*prisma)';/g, () => {
    const spec = toDir === 'infrastructure' ? './db.js' : '#modules/lending/infrastructure/db.js';
    return `import { prisma } from '${spec}';`;
  });
  out = out.replace(/from '@prisma\/client'/g, "from '#generated/prisma/client.js'");
  out = out.replace(/from 'zod'/g, "from 'zod/v3'");

  out = out.replace(/(from\s+|import\s+|import\()'((?:@\/lib\/|\.{1,2}\/)[^']+)'/g, (match, lead, spec) => {
    const key = resolveSpecifier(fromLibFile, spec);
    if (key === null) return match;
    const target = MAP[key];
    if (!target) return `${lead}'${spec}' /* FIXME(port): unmapped ${key} */`;
    const specifier =
      posix.dirname(target) === toDir
        ? `./${posix.basename(target)}.js`
        : `#modules/lending/${target}.js`;
    return `${lead}'${specifier}'`;
  });
  return out;
}

let copied = 0;
let skipped = 0;
for (const [source, target] of Object.entries(MAP)) {
  if (HAND_WRITTEN.has(source)) continue;
  for (const [srcExt, dstExt] of [
    ['.ts', '.ts'],
    ['.test.ts', '.spec.ts'],
  ]) {
    const from = join(libDir, `${source}${srcExt}`);
    if (!existsSync(from)) continue;
    if (srcExt === '.test.ts' && SKIPPED_TESTS.has(source)) continue;
    const to = join(targetDir, `${target}${dstExt}`);
    if (existsSync(to) && !force) {
      skipped += 1;
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, rewrite(readFileSync(from, 'utf8'), `${source}.ts`, `${target}.ts`));
    copied += 1;
  }
}

// Tests whose name is not a library file (loan-cycle.test.ts lives beside the engine).
for (const [source, target] of [['lending/loan-cycle', 'application/loan-cycle']]) {
  const from = join(libDir, `${source}.test.ts`);
  const to = join(targetDir, `${target}.spec.ts`);
  if (existsSync(from) && (force || !existsSync(to))) {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, rewrite(readFileSync(from, 'utf8'), `${source}.ts`, `${target}.ts`));
    copied += 1;
  }
}

console.log(`Ported ${copied} files (${skipped} already present).`);
