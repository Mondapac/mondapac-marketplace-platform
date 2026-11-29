import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { roleLabel } from './role-label.ts';
import type { TeamRole } from './types.ts';

// The seed file is read as text: a panel never imports API code (ADR-0034 decision 9).
const SEED = resolve(__dirname, '../../../api/src/modules/identity/infrastructure/seed');
const seedCodes = (file: string): string[] =>
  [...readFileSync(resolve(SEED, file), 'utf8').matchAll(/seedCode: '([a-z-]+)'/g)].map(
    (match) => match[1] as string,
  );

describe('role copy keys (BUG-005)', () => {
  const t = createTranslator({ locale: 'en-AU', messages });
  const platform = seedCodes('platform-roles.seed.ts');

  it('finds the platform seed roles', () => {
    expect(platform).toContain('certification-reviewer');
  });

  it.each(platform)('the platform role %s has a name, not the fallback', (seedCode) => {
    const role = { seedCode, kind: 'default' } as unknown as TeamRole;
    const label = roleLabel(t as never, role);
    expect(label).not.toBe(t('identity.members.role.unknown'));
    expect(label).not.toContain('identity.role');
  });

  it('names the certification reviewer', () => {
    const role = { seedCode: 'certification-reviewer', kind: 'default' } as unknown as TeamRole;
    expect(roleLabel(t as never, role)).toBe('Certification reviewer');
  });
});
