/**
 * One-off: the lending code was written without `noUncheckedIndexedAccess`;
 * AppCore's backend compiles with it. This adds a non-null assertion (`!`) at
 * each indexed access the compiler now flags, which changes types only — the
 * emitted JavaScript is identical.
 *
 *   node tools/migration/assert-indexed.mjs              (run from backend/)
 *   node ../tools/migration/assert-indexed.mjs "features[\/]lending"   (run from frontend/)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const ts = require('typescript');

const CODES = new Set([2532, 18048, 2322, 2345, 2769]);
const SCOPE = process.argv[2] ? new RegExp(process.argv[2]) : /src[\\/]modules[\\/]lending[\\/]|prisma[\\/]seed-lending|scripts[\\/]lending|test[\\/]lending/;

function pass() {
  const configPath = path.join(process.cwd(), 'tsconfig.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: () => {},
  });
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, incremental: false });
  const edits = new Map();
  for (const file of program.getSourceFiles()) {
    if (!SCOPE.test(file.fileName)) continue;
    for (const d of program.getSemanticDiagnostics(file)) {
      if (!CODES.has(d.code) || d.start === undefined) continue;
      const text = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      if (!/undefined/.test(text)) continue;
      const end = d.start + d.length;
      const snippet = file.text.slice(d.start, end);
      // Only plain value expressions: identifiers, property and element access.
      if (!/^[\w$.[\]()\s'"`+\-*%,?:<>=!&|]+$/.test(snippet) || /^return\b/.test(snippet)) continue;
      if (file.text[end] === '!') continue;
      const list = edits.get(file.fileName) ?? new Set();
      list.add(end);
      edits.set(file.fileName, list);
    }
  }
  let count = 0;
  for (const [fileName, positions] of edits) {
    let text = readFileSync(fileName, 'utf8');
    for (const position of [...positions].sort((a, b) => b - a)) {
      text = `${text.slice(0, position)}!${text.slice(position)}`;
      count += 1;
    }
    writeFileSync(fileName, text);
  }
  return count;
}

let total = 0;
for (let i = 0; i < 4; i += 1) {
  const changed = pass();
  total += changed;
  if (changed === 0) break;
}
console.log(`Inserted ${total} non-null assertions.`);
