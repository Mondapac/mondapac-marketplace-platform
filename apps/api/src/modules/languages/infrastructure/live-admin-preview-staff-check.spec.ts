import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { LiveAdminCheck } from '../../../platform/authz';
import { StartLanguagePreview } from '../application/use-cases/start-language-preview.use-case';
import { LiveAdminPreviewStaffCheck } from './live-admin-preview-staff-check';

// Every read of a staff preview asks the platform again with the start's rule
// (languages.language.view); a failure is false.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const HOLDER = { accountId: id<'Account'>(0xad), sessionId: id<'Session'>(0x61) };

describe('LiveAdminPreviewStaffCheck', () => {
  const request = testCallContext(testMarketContext('AU', 'default'), 'anonymous');

  it('asks with the rule of the start, for the admin who started it', async () => {
    const asked: unknown[] = [];
    const live: LiveAdminCheck = {
      holds: (_request, admin, declaration) => {
        asked.push([admin, declaration.rule]);
        return Promise.resolve(true);
      },
    };
    expect(
      await new LiveAdminPreviewStaffCheck(live, StartLanguagePreview.access).stillHolds(
        request,
        HOLDER,
      ),
    ).toBe(true);
    expect(asked).toEqual([[HOLDER, { kind: 'permissions', allOf: ['languages.language.view'] }]]);
  });

  it('fails closed', async () => {
    const live: LiveAdminCheck = { holds: () => Promise.reject(new Error('down')) };
    expect(
      await new LiveAdminPreviewStaffCheck(live, StartLanguagePreview.access).stillHolds(
        request,
        HOLDER,
      ),
    ).toBe(false);
  });
});
