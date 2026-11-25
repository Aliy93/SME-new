#!/usr/bin/env node
/**
 * The security regression pack's report, for an assessor or a pipeline summary.
 *
 *   CI=1 npm run test:security            # in backend/ and in frontend/
 *   node tools/security/report.mjs [junit.xml …] > security-report.md
 *
 * Reads the JUnit files of both packages (or the given ones) and prints one
 * table per finding. Exits with 1 when a case failed or no case was found, so
 * an empty run never reads as a clean one.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const given = process.argv.slice(2);
const files = given.length
  ? given
  : ['backend/coverage/junit-e2e.xml', 'frontend/coverage/junit.xml'].map((f) => join(ROOT, f));

const unescape = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
const cell = (s) => s.replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\s+/g, ' ');

const blocks = new Map();
const runs = [];
for (const file of files) {
  if (!existsSync(file)) continue;
  const xml = readFileSync(file, 'utf8');
  for (const [, attributes, body] of xml.matchAll(/<testsuite ([^>]*)>([\s\S]*?)<\/testsuite>/g)) {
    const suite = /name="([^"]*)"/.exec(attributes)?.[1] ?? '';
    if (!/security/.test(suite)) continue;
    runs.push(`${suite}, ${/timestamp="([^"]*)"/.exec(attributes)?.[1] ?? 'no time'}`);
    for (const [, testcase, inner = ''] of body.matchAll(/<testcase ([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const [block, ...name] = unescape(/(?:^| )name="([^"]*)"/.exec(testcase)?.[1] ?? '').split(' > ');
      const result = /<failure|<error/.test(inner) ? 'FAILED' : /<skipped/.test(inner) ? 'skipped' : 'passed';
      blocks.set(block, [...(blocks.get(block) ?? []), { name: name.join(' > ') || block, result }]);
    }
  }
}

const cases = [...blocks.values()].flat();
const failed = cases.filter((c) => c.result === 'FAILED').length;
const skipped = cases.filter((c) => c.result === 'skipped').length;
console.log('# Security regression report\n');
console.log(`${cases.length} cases: ${cases.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped.\n`);
for (const run of runs) console.log(`- ${run}`);
for (const [block, list] of blocks) {
  console.log(`\n## ${block}\n\n| Case | Result |\n|---|---|`);
  for (const { name, result } of list) console.log(`| ${cell(name)} | ${result} |`);
}
if (cases.length === 0) console.error('No security cases were found: run the pack with CI=1 first.');
process.exitCode = failed || cases.length === 0 ? 1 : 0;
