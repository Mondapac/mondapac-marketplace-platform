// Answers, keys and addresses of Settings › Integrations › Connections (apps/api settings module,
// ADR-0080): the keys of outside services. No answer holds a key, only its last four characters.

import { connectionService } from './services.ts';

export const CONNECTIONS_VIEW_PERMISSION = 'settings.connections.view';
/** Protected: every change asks for a fresh two-step code. */
export const CONNECTIONS_MANAGE_PERMISSION = 'settings.connections.manage';
export const CONNECTIONS_STEP_UP = 'settings.connections.change';

export const CONNECTIONS_PATH = 'settings/admin/connections';
export const connectionPath = (service: string, action: 'history' | 'test' | 'drafts' | Command) =>
  `${CONNECTIONS_PATH}/${service}/${action}`;
export const applyDraftPath = (draftId: string) =>
  `${CONNECTIONS_PATH}/drafts/${encodeURIComponent(draftId)}/apply`;

export const CONNECTIONS_HREF = '/settings/connections';
export const connectionHref = (service: string) => `${CONNECTIONS_HREF}/${service}`;

/** What an admin does without entering a value. */
export type Command = 'restore' | 'remove' | 'leaked' | 'confirm';
export type CheckOutcome = 'working' | 'refused' | 'no-answer';
type Hints = Readonly<Record<string, string | null>>;

export interface ConnectionField {
  readonly code: string;
  readonly kind: 'secret' | 'identifier' | 'password' | 'public';
  readonly hint: string | null;
  /** The whole value in use, of a `public` field alone. */
  readonly value: string | null;
  /** A first save may leave it blank: the service then uses its standard value. */
  readonly optional: boolean;
  /** False: the values in use have none for it; only the server's own set may lack one. */
  readonly set: boolean;
  /** The service signs its events with it. */
  readonly webhook: boolean;
  /** When the first event signed with the saved value came; null while none has. */
  readonly firstEventAt: string | null;
  /** Until when events signed with the secret before it count too; null: they don't. */
  readonly overlapUntil: string | null;
}

export interface Connection {
  readonly service: string;
  readonly scope: 'site' | 'market';
  /** 0 until the panel held it once. */
  readonly version: number;
  /** Where the values in use come from; `server` is the server's own environment. */
  readonly source: 'panel' | 'server' | 'none';
  readonly reason: 'not-set' | 'removed' | 'unreadable' | 'starting' | 'not-offered' | null;
  /**
   * Whether an admin confirmed that the saved key belongs to Mondapac's own account; until then the
   * service cannot use it. Null: nothing to confirm.
   */
  readonly accountConfirmed: boolean | null;
  /** Whether a new key needs that confirmation. */
  readonly needsAccount: boolean;
  readonly fields: readonly ConnectionField[];
  readonly lastAction:
    'saved' | 'replaced' | 'restored' | 'removed' | 'leaked' | 'confirmed' | null;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly restorableUntil: string | null;
  readonly restorableHints: Hints | null;
  readonly inUse: 'on' | 'off' | 'always';
  /** The address to register with the service; null inside it when the market has none yet. */
  readonly callback: { readonly address: string | null } | null;
  /** Whether an entered key is tested before it is saved. */
  readonly tested: boolean;
  readonly testable: boolean;
  /** Nothing is saved or restored without the service's own answer to the test. */
  readonly mustAnswer: boolean;
  readonly check: { readonly outcome: CheckOutcome; readonly checkedAt: string } | null;
  /** Why nothing can be saved here, as an error code; null when it can. */
  readonly blockedBy: string | null;
  readonly subjects: Readonly<Record<Command, string>>;
}

/** A new or restored key that waits: the admin still has to confirm its account. */
export const waitsForAccount = ({ source, accountConfirmed }: Connection): boolean =>
  source === 'panel' && accountConfirmed === false;

/** A saved key that is not used, because this server cannot read it or does not use the service. */
export const holdsUnusedKey = ({ source, reason, lastAction }: Connection): boolean =>
  source === 'none' &&
  (reason === 'unreadable' ||
    (reason === 'not-offered' && lastAction !== 'removed' && lastAction !== 'leaked'));

export interface ConnectionChange {
  readonly version: number;
  readonly action: NonNullable<Connection['lastAction']>;
  readonly hints: Hints | null;
  readonly changedAt: string;
  readonly changedBy: string | null;
}

export interface DraftedConnection {
  readonly id: string;
  readonly subject: string;
}

/** The services of an answer this page has words for, in page order; null when it is not readable. */
export function connectionsOf(body: unknown): readonly Connection[] | null {
  const services = (body as { services?: unknown } | null)?.services;
  if (!Array.isArray(services)) return null;
  return (services as Connection[]).filter(
    ({ service }) => connectionService(service) !== undefined,
  );
}

export function connectionChangesOf(body: unknown): readonly ConnectionChange[] | null {
  const changes = (body as { changes?: unknown } | null)?.changes;
  return Array.isArray(changes) ? (changes as ConnectionChange[]) : null;
}
