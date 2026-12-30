import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Next's `reset` alone never recovers a tab from before a release (docs/design/open-tabs-during-a-release.md).
it('gives every error page a Try again that can reload', () => {
  const app = join(import.meta.dirname, '../app');
  const pages = globSync('**/error.tsx', { cwd: app });
  expect(pages.length).toBeGreaterThan(5);
  for (const page of pages) {
    const source = readFileSync(join(app, page), 'utf8');
    if (source.includes("export { default } from '../(shop)/error.tsx'")) continue;
    expect(source, page).toContain('retryRoute(error, retry)');
  }
});
