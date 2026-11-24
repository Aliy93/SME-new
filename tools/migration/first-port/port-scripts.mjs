/**
 * One-off: ports the SME-L command-line scripts (demo seed, worker, ledger
 * verification, data fixes) to the AppCore backend.
 *
 *   node tools/migration/port-scripts.mjs <SME-L> <backend>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { MAP } from './lib-map.mjs';

const [, , smeDir, backendDir] = process.argv;

const SCRIPTS = [
  ['prisma/seed-demo.ts', 'prisma/seed-lending-demo.ts'],
  ['src/worker.ts', 'scripts/lending/worker.ts'],
  ['src/verify-ledger.ts', 'scripts/lending/verify-ledger.ts'],
  ['src/backfill-borrower-phones.ts', 'scripts/lending/backfill-borrower-phones.ts'],
  ['src/migrate-documents.ts', 'scripts/lending/migrate-documents.ts'],
];

for (const [from, to] of SCRIPTS) {
  const fromDir = posix.dirname(from);
  const up = posix.relative(posix.dirname(to), 'src/modules/lending');
  let text = readFileSync(join(smeDir, from), 'utf8').split('\r\n').join('\n');
  text = text.replace(
    /import prisma from '[^']*prisma';/,
    `import { openLendingDatabase } from '${up}/infrastructure/script-db.js';`,
  );
  text = text.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (match, lead, spec) => {
    if (spec.endsWith('script-db.js')) return match;
    const resolved = posix.normalize(posix.join(fromDir, spec));
    const key = resolved.replace(/^src\/lib\//, '');
    const target = MAP[key];
    if (!target) return `${lead}'${spec}' /* FIXME(port): unmapped ${resolved} */`;
    return `${lead}'${up}/${target}.js'`;
  });
  // The first statement after the imports opens the database.
  const lastImport = [...text.matchAll(/^import [^;]+;\n/gm)].pop();
  const at = lastImport.index + lastImport[0].length;
  text = `${text.slice(0, at)}\nconst prisma = openLendingDatabase();\n${text.slice(at)}`;
  const target = join(backendDir, to);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  console.log(`${from} → ${to}`);
}
