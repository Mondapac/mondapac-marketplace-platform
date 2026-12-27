import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MAX_MONEY_CHECK_ROWS,
  type CardPaymentsOfDayRequest,
  type MoneyCheckDayRequest,
  type MoneyCheckFailure,
  type MoneyCheckNamedRequest,
} from '../contracts/ordering-money-check.facade';
import type { MoneyCheckReader } from './ports/money-check.reader';

export interface MoneyCheckDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: MoneyCheckReader;
}

const PROVIDER_REF = /^(pi|re|pyr)_[A-Za-z0-9_]{1,200}$/;

const isInstant = (value: unknown): boolean =>
  typeof (value as { epochNanoseconds?: unknown } | null | undefined)?.epochNanoseconds ===
  'bigint';
const isId = (value: unknown): boolean => typeof value === 'string' && parseId(value).ok;

export const isDay = ({ window, after }: MoneyCheckDayRequest): boolean =>
  isInstant(window?.from) &&
  isInstant(window.to) &&
  window.from.epochNanoseconds < window.to.epochNanoseconds &&
  (after === null || (isInstant(after?.at) && isId(after.id)));

export const isPaymentsDay = (request: CardPaymentsOfDayRequest): boolean =>
  isDay(request) && ['confirmed', 'unconfirmed'].includes(request.group);

export const isNamed = ({ ids, providerRefs }: MoneyCheckNamedRequest): boolean =>
  Array.isArray(ids) &&
  Array.isArray(providerRefs) &&
  ids.length <= MAX_MONEY_CHECK_ROWS &&
  providerRefs.length <= MAX_MONEY_CHECK_ROWS &&
  ids.every(isId) &&
  providerRefs.every((ref) => typeof ref === 'string' && PROVIDER_REF.test(ref));

/** Validates, then reads in a read-only unit. The reads for the money check run as the system only. */
export async function readIf<O>(
  valid: boolean,
  { unitOfWork, reader }: MoneyCheckDependencies,
  context: CallContext,
  read: (reader: MoneyCheckReader) => Promise<O>,
): Promise<Result<O, MoneyCheckFailure>> {
  if (!valid) return err({ code: 'validation.failed' });
  return unitOfWork.run<O, MoneyCheckFailure>(context.market, async () => ok(await read(reader)), {
    readOnly: true,
  });
}
