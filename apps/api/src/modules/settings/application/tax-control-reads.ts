import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { TAX_DIFFERENCE_DAYS_CODE } from '../domain/definitions';
import type { SecondAdmins } from './ports/second-admins';
import type { SettingsDependencies } from './settings-dependencies';
import { readSettingValue } from './settings-flow';

export interface ReadTaxControlsDependencies {
  readonly settings: SettingsDependencies;
  readonly secondAdmins: SecondAdmins;
}

/** The days of a new difference, for the admin's read and the system's. */
export const taxDifferenceDays = async (
  { settings }: ReadTaxControlsDependencies,
  context: CallContext,
): Promise<Result<number, never>> =>
  ok(Number(await readSettingValue(settings, context, TAX_DIFFERENCE_DAYS_CODE)));
