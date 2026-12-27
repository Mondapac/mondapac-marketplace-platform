import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AreaWaitingSecrets, AreaWaitingStore } from './ports/area-waiting';

/**
 * What the link of a mail finds. `gone`: there is no such entry, whatever the reason (over, left,
 * mailed, a newer request took its place, or a token nobody made).
 */
export type AreaWaitingLinkAnswer =
  { readonly state: 'waiting' | 'on-list'; readonly postcode: string } | { readonly state: 'gone' };

export interface AreaWaitingLinkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly waiting: AreaWaitingStore;
  readonly waitingSecrets: AreaWaitingSecrets;
  readonly clock: Clock;
}

export type AreaWaitingLinkInput = { readonly token: unknown };
export const GONE: AreaWaitingLinkAnswer = { state: 'gone' };
