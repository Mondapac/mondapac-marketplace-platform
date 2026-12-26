import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type {
  ChangeActorSource,
  ChangeScope,
  LastChanged,
} from '../../../platform/audit/change-trail';
import {
  isPlatformAdminActor,
  type AuthorisationCheck,
  type StepUpProofConsumer,
  type StepUpRefusal,
} from '../../../platform/authz';
import type { SystemRequestRecorder } from '../../../platform/change-review/change-review';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { LanguagesFacade } from '../../languages';
import type { MailDefinition } from '../../../platform/mail/texts/mail-registry';
import { mailDefinition, registeredMailId } from '../../../platform/mail/texts/mail-registry';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import {
  defaultMailTexts,
  EDITABLE_MAIL_IDS,
  type MailTextProblem,
} from '../../../platform/mail/texts/edited-text';
import { MailTextDraftDiscarded, MailTextDraftSaved, MailTextPublished } from '../domain/audit';
import type { MailTextRow } from '../domain/mail-text';
import type { NotificationsDependencies } from './notifications-dependencies';
import type { MailTextAdminRepository } from './ports/mail-text-admin.repository';

// What every use case of the emails' texts shares (email texts plan PR 1.1): the ports, the refusals, and
// which mail a request speaks of.

export interface MailTextDependencies extends NotificationsDependencies {
  readonly texts: MailTextAdminRepository;
  readonly ids: IdGenerator;
  readonly outbox: OutboxWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly actors: ChangeActorSource;
  /** System requests: a second admin's look at a publish, when the Market asks for one. */
  readonly review: SystemRequestRecorder;
  readonly authorisation: AuthorisationCheck;
  readonly languages: Pick<LanguagesFacade, 'mailLanguageCount' | 'outdatedMailKeys'>;
}

export type FieldProblem = { readonly path: string; readonly code: string };

export type MailTextFailure =
  | StepUpRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  /** No such mail or state, or no such revision of its history. */
  | { readonly code: 'notifications.mail-text-not-found' }
  /** Nobody edits this mail: a security mail of admins, or one that has no parts yet. */
  | { readonly code: 'notifications.mail-text-not-editable' }
  /** It has no typed parts yet, so there is nothing to show or test. */
  | { readonly code: 'notifications.mail-text-not-ready' }
  /** The admin's own address is not confirmed, so a test has nowhere to go. */
  | { readonly code: 'notifications.mail-text-test-no-address' }
  | { readonly code: 'notifications.mail-text-editing-off' }
  | { readonly code: 'notifications.mail-text-no-draft' }
  | { readonly code: 'notifications.mail-text-unchanged' }
  /** The code's own text changed after the draft was saved: look at it, then save again. */
  | { readonly code: 'notifications.mail-text-default-changed' }
  /** The change touches a slot or a paragraph, so the translations cannot stand. */
  | { readonly code: 'notifications.mail-text-not-a-small-fix' }
  | {
      readonly code: 'notifications.mail-text-problems';
      readonly problems: readonly MailTextProblem[];
    }
  | { readonly code: 'notifications.mail-text-limit'; readonly retryAt: Temporal.Instant }
  | { readonly code: 'notifications.conflict'; readonly lastChanged?: LastChanged | null };

export const invalid = (path: string, code: string) =>
  ({ code: 'validation.failed', fields: [{ path, code }] }) as const;

/** The admin who asks, as themselves; null for anybody else and in a session that acts as somebody. */
export const editorOf = ({ actor }: CallContext): Id<'Account'> | null =>
  isPlatformAdminActor(actor) && actor.kind === 'authenticated' ? actor.accountId : null;

/** The mail and state a request names; the state is null for a mail without states. */
export interface MailTextKey {
  readonly mailId: unknown;
  readonly stateId: unknown;
}

export interface NamedMail {
  readonly mailId: string;
  readonly stateId: string | null;
  readonly mail: MailDefinition;
  /** Null: the mail has no typed parts yet. */
  readonly texts: MailTexts | null;
}

export function namedMail({ mailId, stateId }: MailTextKey): NamedMail | null {
  const id = typeof mailId === 'string' ? registeredMailId(mailId) : null;
  if (id === null || (stateId !== null && typeof stateId !== 'string')) return null;
  const mail = mailDefinition(id);
  const known =
    stateId === null
      ? mail.states === undefined
      : mail.states?.some((state) => state.id === stateId) === true;
  return known ? { mailId: id, stateId, mail, texts: defaultMailTexts(id, stateId) } : null;
}

/** The same, for a change: the mail has parts, somebody may edit it and one of them is open. */
export function editableMail(
  key: MailTextKey,
): Result<NamedMail & { readonly texts: MailTexts }, MailTextFailure> {
  const named = namedMail(key);
  if (named === null) return err({ code: 'notifications.mail-text-not-found' });
  const { texts } = named;
  return texts === null || !(EDITABLE_MAIL_IDS as readonly string[]).includes(named.mailId)
    ? err({ code: 'notifications.mail-text-not-editable' })
    : ok({ ...named, texts });
}

export const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The change of one text, for "last changed by". */
const changesOf = (id: string): ChangeScope => ({
  actions: [MailTextDraftDiscarded.action, MailTextDraftSaved.action, MailTextPublished.action],
  targetId: id,
});

export const lastChangeOf = (
  deps: Pick<MailTextDependencies, 'trail'>,
  context: CallContext,
  row: Pick<MailTextRow, 'id'> | null,
): Promise<LastChanged | null> =>
  row === null ? Promise.resolve(null) : deps.trail.lastChanged(context, changesOf(row.id));

/** A conflict with the change that won, read in a unit of its own once the refused one is over. */
export async function withWinner<E extends { readonly code: string }>(
  deps: Pick<MailTextDependencies, 'trail' | 'texts' | 'unitOfWork'>,
  context: CallContext,
  key: MailTextKey,
  error: E,
): Promise<E | Extract<MailTextFailure, { code: 'notifications.conflict' }>> {
  const named = error.code === 'notifications.conflict' ? namedMail(key) : null;
  if (named === null) return error;
  const row = await readRow(deps, context.market, named);
  return {
    code: 'notifications.conflict',
    lastChanged: await lastChangeOf(deps, context, row),
  };
}

export async function readRow(
  deps: Pick<MailTextDependencies, 'texts' | 'unitOfWork'>,
  market: MarketContext,
  { mailId, stateId }: Pick<NamedMail, 'mailId' | 'stateId'>,
): Promise<MailTextRow | null> {
  const read = await deps.unitOfWork.run<MailTextRow | null, never>(
    market,
    async () => ok(await deps.texts.find(market, mailId, stateId)),
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}
