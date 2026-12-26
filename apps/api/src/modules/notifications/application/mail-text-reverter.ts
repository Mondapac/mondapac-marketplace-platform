import { isDeepStrictEqual } from 'node:util';
import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type {
  RevertOutcome,
  RevertRequest,
  SystemChangeReverter,
} from '../../../platform/change-review/change-review';
import { mailDefinition, registeredMailId } from '../../../platform/mail/texts/mail-registry';
import { NOTIFICATIONS_MAIL_TEXT_PUBLISH } from '../contracts/permissions';
import { editorOf, type MailTextDependencies } from './mail-text-editing';
import { fittingText, putInForce } from './mail-text-publish-flow';

/**
 * Puts back the text before a publish that a second admin rejected, or that its author withdrew. It runs
 * in the open unit of that decision. Who decides must hold the publish key too. A text before that no
 * longer fits its mail gives way to the default, and so does any text while the Market has the editing off.
 * The draft stays as it is.
 */
export class MailTextReverter implements SystemChangeReverter {
  constructor(private readonly deps: MailTextDependencies) {}

  async check(context: CallContext): Promise<'ok' | 'not-permitted'> {
    if (editorOf(context) === null) return 'not-permitted';
    try {
      const decision = await this.deps.authorisation.check(context, {
        name: 'notifications.revert-mail-text',
        rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_PUBLISH.key] },
      });
      return decision.allowed ? 'ok' : 'not-permitted';
    } catch {
      return 'not-permitted';
    }
  }

  async revert(context: CallContext, request: RevertRequest): Promise<RevertOutcome> {
    const { deps } = this;
    const { market } = context;
    const by = editorOf(context);
    if (by === null) return 'not-permitted';
    const id = parseId<'MailText'>(request.subjectRef);
    const row = id.ok ? await deps.texts.findById(market, id.value) : null;
    if (row === null) return 'gone';
    // The words decide, not the revision: a later publish that was withdrawn puts these words back under a
    // new revision, and the review of them must still be able to take them out. The
    // default is no words of anybody: the emergency return may have put it there, and that one stays.
    const { revision } = request.after;
    const judged =
      typeof revision === 'number' ? await deps.texts.revision(market, row.id, revision) : null;
    if (judged === null || (judged.text === null && row.revision !== revision)) {
      return 'changed-since';
    }
    if (!isDeepStrictEqual(judged.text, row.published)) return 'changed-since';
    const before = request.before.revision;
    const kept =
      typeof before === 'number' && before > 0
        ? await deps.texts.revision(market, row.id, before)
        : null;
    const text = deps.policy.isMailTextEditingOn(market)
      ? fittingText(row, kept?.text ?? null)
      : null;
    const reverted = await putInForce(
      deps,
      context,
      row,
      {
        action: text === null ? 'reset' : 'published',
        text,
        changeKind: 'meaning-changed',
        note: null,
        proof: null,
        requestId: request.requestId,
      },
      true,
      { at: deps.clock.now(), by },
    );
    return reverted === null ? 'changed-since' : 'reverted';
  }

  /** The mail's name in the panel. */
  async describe(
    { market }: CallContext,
    subjectRefs: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const read = await this.deps.unitOfWork.run<ReadonlyMap<string, string>, never>(
      market,
      async () => {
        const labels = new Map<string, string>();
        for (const row of await this.deps.texts.all(market)) {
          const mail = subjectRefs.includes(row.id) ? registeredMailId(row.mailId) : null;
          if (mail !== null) labels.set(row.id, `Email: ${mailDefinition(mail).name}`);
        }
        return ok(labels);
      },
      { readOnly: true },
    );
    return read.ok ? read.value : new Map<string, string>();
  }
}
