import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { roleLabel } from './role-label.ts';
import { roleOptions } from './role-options.ts';
import type { PlatformRole, TeamRole } from './types.ts';

const t = createTranslator({ locale: 'en-AU', messages });

const custom = (name: string | null | undefined): PlatformRole => ({
  roleId: '0190a000-0000-7000-8000-0000000000c1',
  kind: 'custom',
  seedCode: null,
  ...(name === undefined ? {} : { name }),
  permissionCount: 3,
  grantable: true,
});

describe('custom role names in labels and pickers', () => {
  it('shows a custom role by its own name', () => {
    expect(roleLabel(t as never, custom('Night shift lead'))).toBe('Night shift lead');
  });

  it('falls back to the generic label when the name is missing or blank', () => {
    const generic = t('identity.members.role.custom');
    expect(roleLabel(t as never, custom(undefined))).toBe(generic);
    expect(roleLabel(t as never, custom(null))).toBe(generic);
    expect(roleLabel(t as never, custom('   '))).toBe(generic);
  });

  it('ignores a name on a seeded role and labels it from its seed code', () => {
    const role = {
      roleId: '0190a000-0000-7000-8000-0000000000c2',
      kind: 'default',
      seedCode: 'certification-reviewer',
      name: 'Spoofed',
    } as TeamRole;
    expect(roleLabel(t as never, role)).toBe('Certification reviewer');
  });

  it('names custom roles in the role picker options', () => {
    const [option] = roleOptions(t as never, [custom('Night shift lead')]);
    expect(option?.label.startsWith('Night shift lead · ')).toBe(true);
    expect(option?.label).not.toContain(t('identity.members.role.custom'));
  });
});
