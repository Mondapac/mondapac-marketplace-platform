import type { StoreSchedule } from './store-schedule';

/**
 * What a reader of schedules gets for one seller (ADR-0064 decision 8); every asked id has one.
 * `unreadable` is a failure for that seller, never "always open". `no-approved-seller` is an
 * answer: no file here or no approved revision, so nothing new is sold, while an order already
 * placed goes on by the Market's hours.
 */
export type StoreScheduleAnswer =
  | { readonly kind: 'schedule'; readonly schedule: StoreSchedule }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'no-approved-seller' };
