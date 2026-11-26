import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolePages } from './console-pages.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const lending = path.resolve(here, '../..');
const frontendApp = path.resolve(here, '../../../../../../frontend/src/app/(app)');

const ID = 'some-id';
const links = Object.entries(consolePages).map(([name, page]): [string, string] => [
  name,
  typeof page === 'string' ? page : page(ID),
]);

/** The page file behind an address; a record's id is the [id] folder. */
const pageFile = (href: string): string =>
  path.join(
    frontendApp,
    ...href
      .split('?')[0]!
      .split('/')
      .filter(Boolean)
      .map((part) => (part === ID ? '[id]' : part)),
    'page.tsx',
  );

// The backend image is built without the frontend beside it.
describe.skipIf(!existsSync(frontendApp))('the console pages the API links to', () => {
  it.each(links)('%s is a page of the console', (_name, href) => {
    expect(existsSync(pageFile(href)), `${href} → ${pageFile(href)}`).toBe(true);
  });
});

it('links in the lending module come from consolePages, never from the API’s own paths', () => {
  const sources = readdirSync(lending, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .map((file) => ({ file, text: readFileSync(path.join(lending, file), 'utf8') }));
  expect(sources.length).toBeGreaterThan(100);
  const wrong = sources.filter(({ text }) => /href: ['`]\/lending\//.test(text)).map(({ file }) => file);
  expect(wrong).toEqual([]);
});
