import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { acceptedValue, findDefinition, SOCIAL_NONE } from '../domain/definitions';
import type { SettingsDependencies } from './settings-dependencies';

export type CompanyDetailsDependencies = Pick<SettingsDependencies, 'unitOfWork' | 'settings'>;

/**
 * The Market's stored Business details by code, in a read-only unit of its own. A value that is not set,
 * or that its definition no longer allows, is null. Throws when the store cannot be read.
 */
export async function readCompanyDetails(
  deps: CompanyDetailsDependencies,
  market: MarketContext,
): Promise<(code: string) => string | null> {
  const rows = await deps.unitOfWork.run(market, async () => ok(await deps.settings.list(market)), {
    readOnly: true,
  });
  if (!rows.ok) throw new Error('settings: the Business details could not be read');
  return (code) => {
    const row = rows.value.find((candidate) => candidate.code === code);
    const value = row === undefined ? null : acceptedValue(findDefinition(code)!, row.value);
    return value === null || value === SOCIAL_NONE ? null : value;
  };
}
