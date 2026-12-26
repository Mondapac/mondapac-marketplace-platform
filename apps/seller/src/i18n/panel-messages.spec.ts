import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import nextConfig from '../../next.config.ts';

// The formatter itself is tested in apps/admin/src/i18n/panel-messages.spec.ts.
it("puts the panels' number format in the place of next-intl's message formatter", () => {
  const app = path.resolve(import.meta.dirname, '../..');
  const alias = nextConfig.turbopack?.resolveAlias as Record<string, string> | undefined;
  expect(alias?.['use-intl/format-message']).toMatch(/icu-messages-isolated\.ts$/);
  for (const file of Object.values(alias ?? {})) {
    expect(existsSync(path.resolve(app, file))).toBe(true);
  }
});
