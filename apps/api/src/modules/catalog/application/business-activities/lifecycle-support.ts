import { ok } from '@mondapac/shared-kernel';
import type { Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { SellerActivityReader } from '../ports/seller-activity.reader';
import { invalid, type ValidationFailure } from './business-activity-views';

/** The longest reason of a retirement (the sellers' change log keeps the same limit). */
export const RETIRE_REASON_MAX = 300;

export type LifecycleFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'business-activity.not-found' }
  | { readonly code: 'business-activity.in-use' }
  | { readonly code: 'business-activity.not-inactive' }
  | { readonly code: 'business-activity.already-inactive' }
  | { readonly code: 'business-activity.already-active' }
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

export interface LifecycleDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activities: BusinessActivityRepository;
  readonly activityReader: BusinessActivityReader;
  readonly sellerActivities: SellerActivityReader;
  readonly clock: Clock;
  /** Numbers the revision each write appends. */
  readonly ids: IdGenerator;
}

/** Reads the reason of a retirement: 1 to 300 characters, no control characters. */
export function reasonOf(raw: unknown): Result<string, ValidationFailure> {
  if (typeof raw !== 'string') return invalid('reason', raw === undefined ? 'required' : 'type');
  const text = raw.trim();
  if (text === '') return invalid('reason', 'required');
  if ([...text].length > RETIRE_REASON_MAX) return invalid('reason', 'length');
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(text.replace(/ /g, ''))) return invalid('reason', 'characters');
  return ok(text);
}

export function setStatus(
  deps: LifecycleDependencies,
  state: BusinessActivityState,
  status: 'active' | 'inactive',
): BusinessActivityState {
  return { ...state, status, updatedAt: deps.clock.now(), version: state.version + 1 };
}
