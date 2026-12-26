import type { StoreBreak, StoreSchedule } from './store-schedule';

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

/**
 * What a reader of breaks gets for one seller; every asked id has one. `none`: no pause and no closed
 * days in force (a busy store too). It does not say that the seller may sell now. `break` carries the store's IANA zone, for its dates.
 * `unreadable` is a failure for that seller only, never `none`.
 */
export type StoreBreakAnswer =
  | { readonly kind: 'none' }
  | { readonly kind: 'break'; readonly break: StoreBreak; readonly zone: string }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'no-approved-seller' };
