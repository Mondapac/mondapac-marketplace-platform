import type { BeforeApproval } from '../catalog/types.ts';
import { STORE_HOURS_HREF, type StoreHoursView } from '../store-hours/types.ts';
import type { StoreProfileView } from '../store-profile/types.ts';

// "Get ready while you wait" (sign-up PR 3.2): what a seller may do while its application is read.

export interface PrepareStep {
  readonly id: 'two-step' | 'products' | 'hours' | 'profile';
  /** `unknown`: its read failed. */
  readonly state: 'done' | 'todo' | 'unknown';
  /** The line under the title: `sellers.waiting.<id>.<text>`. */
  readonly text: string;
  readonly count?: number;
  readonly max?: number;
  /** The button: `sellers.waiting.action.<label>`. */
  readonly action?: { readonly href: string; readonly label: string };
}

type Read<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error' };

/** Each read as its own answer; null when it is closed to this seller: the step is left out. */
export interface PrepareReads {
  readonly secondFactorActive: boolean;
  readonly products: Read<BeforeApproval> | null;
  readonly hours: Read<StoreHoursView> | null;
  readonly profile: Read<StoreProfileView> | null;
}

function products(read: Read<BeforeApproval>): PrepareStep {
  const open = { href: '/products', label: 'open-products' };
  if (read.kind === 'error')
    return { id: 'products', state: 'unknown', text: 'todo', action: open };
  const { products: count, maxProducts: max } = read.value;
  return count === 0
    ? {
        id: 'products',
        state: 'todo',
        text: 'todo',
        max,
        action: { href: '/products/new', label: 'add-product' },
      }
    : { id: 'products', state: 'done', text: 'done', count, max, action: open };
}

function hours(read: Read<StoreHoursView>): PrepareStep {
  const action = { href: STORE_HOURS_HREF, label: 'set-hours' };
  if (read.kind === 'error') return { id: 'hours', state: 'unknown', text: 'todo', action };
  return read.value.week === null
    ? { id: 'hours', state: 'todo', text: 'todo', action }
    : { id: 'hours', state: 'done', text: 'done', action: { ...action, label: 'change-hours' } };
}

function profile(read: Read<StoreProfileView>): PrepareStep {
  const action = { href: '/settings/store-profile', label: 'open-profile' };
  if (read.kind === 'error') return { id: 'profile', state: 'unknown', text: 'todo', action };
  const logo = read.value.logo !== null;
  const about = Object.values(read.value.about).some((text) => text.trim() !== '');
  if (logo && about) return { id: 'profile', state: 'done', text: 'done', action };
  return {
    id: 'profile',
    state: 'todo',
    text: logo ? 'no-about' : about ? 'no-logo' : 'todo',
    action,
  };
}

export function prepareStepsOf(reads: PrepareReads): readonly PrepareStep[] {
  return [
    reads.secondFactorActive
      ? { id: 'two-step', state: 'done', text: 'done' }
      : {
          id: 'two-step',
          state: 'todo',
          text: 'todo',
          action: { href: '/account/security', label: 'turn-on' },
        },
    ...(reads.products === null ? [] : [products(reads.products)]),
    ...(reads.hours === null ? [] : [hours(reads.hours)]),
    ...(reads.profile === null ? [] : [profile(reads.profile)]),
  ];
}
