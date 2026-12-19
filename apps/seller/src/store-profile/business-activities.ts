import type { ApiFailure } from '../api/client.ts';
import { activityName } from '../setup/activity-name.ts';
import type { ActivityChoice } from '../setup/types.ts';

// The Business activities card of the Store profile page (business activities v2 phase 3): what
// the store carries, the open change request and the latest decided ones. The API answers
// `GET sellers/own-activity-requests`; the names and departments come from
// `GET catalog/own/business-activities`.

/** Who may see the card and ask for a change (the API's `sellers.business-identity.edit`). */
export const ACTIVITY_REQUEST_PERMISSION = 'sellers.business-identity.edit';
/** The names a store has never seen come from this list too (`catalog.own-product.edit`). */
export const ACTIVITY_CHOICES_PERMISSION = 'catalog.own-product.edit';
export const ACTIVITY_REQUESTS_PATH = 'sellers/own-activity-requests';
export const ACTIVITY_CHOICES_PATH = 'catalog/own/business-activities';
/** The query that opens the request dialog when the page loads (from a "no activity" banner). */
export const REQUEST_CHANGE_QUERY = 'request';
export const REQUEST_CHANGE_VALUE = 'business-activity';
export const REQUEST_CHANGE_HREF = `/settings/store-profile?${REQUEST_CHANGE_QUERY}=${REQUEST_CHANGE_VALUE}`;
export const ACTIVITY_NOTE_MAX = 500;

export type ActivityRequestStatus = 'open' | 'approved' | 'turned-down' | 'withdrawn';

export interface ActivitySet {
  readonly mainActivityId: string | null;
  readonly extraActivityIds: readonly string[];
}

export interface ActivityRequest {
  readonly id: string;
  readonly version: number;
  readonly status: ActivityRequestStatus;
  readonly before: ActivitySet;
  readonly requested: {
    readonly mainActivityId: string;
    readonly extraActivityIds: readonly string[];
  };
  readonly note: string;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly reason: string | null;
}

export interface ActivityRequests {
  readonly assigned: ActivitySet;
  readonly open: ActivityRequest | null;
  /** Newest first, the open one included. */
  readonly latest: readonly ActivityRequest[];
}

/** An activity the seller may choose, with the departments it opens (null: not known now). */
export interface ActivityChoiceWithDepartments extends ActivityChoice {
  readonly departments?: readonly string[] | null;
}

export interface ActivityCatalogue {
  readonly items: readonly ActivityChoiceWithDepartments[];
  readonly defaultLocale: string;
}

/** The card's data; null when the member may not ask for a change. */
export interface BusinessActivitiesCardData {
  readonly requests: ActivityRequests;
  readonly catalogue: ActivityCatalogue;
}

export interface NamedActivity {
  readonly id: string;
  readonly name: string;
  readonly departments: readonly string[] | null;
  /** False when the activity is no longer offered (not in the active list). */
  readonly known: boolean;
}

/** The activity's name in the seller's language, its departments, or an unknown placeholder. */
export function namedActivity(
  id: string,
  catalogue: ActivityCatalogue,
  locale: string,
  unknownName: string,
): NamedActivity {
  const choice = catalogue.items.find((item) => item.id === id);
  if (choice === undefined) return { id, name: unknownName, departments: null, known: false };
  return {
    id,
    name: activityName(choice, locale, catalogue.defaultLocale),
    departments: choice.departments ?? null,
    known: true,
  };
}

export interface ActivityChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The new main activity when it changes, else null. */
  readonly newMain: string | null;
}

/** What a request changes: activities added, removed, and the main one when it moves. */
export function changeOf(before: ActivitySet, requested: ActivitySet): ActivityChange {
  const was = new Set([before.mainActivityId, ...before.extraActivityIds].filter(isId));
  const next = new Set([requested.mainActivityId, ...requested.extraActivityIds].filter(isId));
  return {
    added: [...next].filter((id) => !was.has(id)),
    removed: [...was].filter((id) => !next.has(id)),
    newMain: requested.mainActivityId !== before.mainActivityId ? requested.mainActivityId : null,
  };
}

const isId = (value: string | null): value is string => value !== null;

/** True when two sets hold the same main activity and the same extras, in any order. */
export function sameSet(a: ActivitySet, b: ActivitySet): boolean {
  if (a.mainActivityId !== b.mainActivityId) return false;
  const left = [...a.extraActivityIds].sort();
  const right = [...b.extraActivityIds].sort();
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** The newest decided request to tell the seller about, if it is newer than any open one. */
export function lastDecided(requests: ActivityRequests): ActivityRequest | null {
  if (requests.open !== null) return null;
  const newest = requests.latest[0];
  if (newest === undefined || newest.status === 'open' || newest.status === 'withdrawn') {
    return null;
  }
  return newest;
}

export interface RequestProblem {
  /** A message key for the dialog's banner; null when a field carries the problem. */
  readonly form: string | null;
  readonly fields: Readonly<Record<string, string>>;
  readonly retryAfterSeconds?: number;
}

const FIELD_KEYS: Readonly<Record<string, string>> = {
  required: 'store-profile.activities.request.error.main-required',
  'not-active': 'store-profile.activities.request.error.not-active',
  length: 'store-profile.activities.request.error.too-many-extras',
  duplicate: 'store-profile.activities.request.error.duplicate',
};

/** The message for a refused request or withdrawal. */
export function requestProblemOf(failure: ApiFailure): RequestProblem {
  const base = 'store-profile.activities.request.error.';
  switch (failure.code) {
    case 'validation.failed': {
      const problems = failure.details?.fields ?? [];
      if (problems.some((entry) => entry.code === 'unchanged')) {
        return { form: `${base}unchanged`, fields: {} };
      }
      const fields: Record<string, string> = {};
      for (const entry of problems) {
        if (entry.path === 'note') {
          fields['note'] = `${base}note`;
        } else if (entry.path === 'mainActivityId') {
          fields['mainActivityId'] = FIELD_KEYS[entry.code] ?? `${base}invalid`;
        } else if (entry.path.startsWith('extraActivityIds')) {
          fields['extraActivityIds'] = FIELD_KEYS[entry.code] ?? `${base}invalid`;
        }
      }
      return Object.keys(fields).length === 0
        ? { form: `${base}invalid`, fields: {} }
        : { form: null, fields };
    }
    case 'activity-request.open-exists':
      return { form: `${base}open-exists`, fields: {} };
    case 'activity-request.too-many':
      return { form: `${base}too-many`, fields: {} };
    case 'activity-request.not-open':
    case 'activity-request.not-found':
    case 'conflict.stale':
      return { form: `${base}stale`, fields: {} };
    case 'request.throttled':
      return {
        form: `${base}throttled`,
        fields: {},
        retryAfterSeconds: failure.details?.retryAfterSeconds ?? 60,
      };
    case 'access.denied':
      return { form: `${base}denied`, fields: {} };
    case 'request.csrf':
      return { form: `${base}csrf`, fields: {} };
    default:
      return { form: failure.status === 0 ? `${base}network` : `${base}unavailable`, fields: {} };
  }
}
