import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The admins who count where two must agree (ADR-0073 decision 10.2). */
export interface SecondAdmins {
  /** Null when they cannot be read: the caller refuses. Never throws. Not inside an open unit. */
  settled(context: CallContext): Promise<readonly Id<'Account'>[] | null>;
}
export const SECOND_ADMINS = Symbol('SECOND_ADMINS');
