import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  REPLY_TEMPLATE_MAX_PER_SELLER,
  validateReplyTemplateInput,
} from '../domain/reply-templates';
import { checkText } from '../domain/text-checks';
import { isActingAs } from './caller';
import type { ReviewsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { ReplyTemplateRecord } from './ports/reply-template.repository';
import type { ReviewsDependencies } from './reviews-dependencies';
import { sellerOf } from './seller-flow';

// A shop's saved reply texts (reviews v2 phase 7). The seller comes from the session, never from
// the request; writes are refused in an acting-as session. A text is plain text of at most the
// Market's reply length and goes through the same checks as a reply when it is saved, so a shop
// hears about a phone number or a link at once; it is checked again when it is sent as a reply.
// A text is never logged, audited, evented or put in a failure.

const denied = err({ code: 'access.denied' } as const);

export interface ReplyTemplateView {
  readonly id: Id<'ReplyTemplate'>;
  readonly name: string;
  readonly body: string;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

const view = (record: ReplyTemplateRecord): ReplyTemplateView => ({
  id: record.id,
  name: record.name,
  body: record.body,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
});

function writingSeller(context: CallContext): Id<'Seller'> | null {
  const sellerId = sellerOf(context);
  return sellerId === null || isActingAs(context) ? null : sellerId;
}

const parseTemplateId = (value: unknown): Id<'ReplyTemplate'> | null => {
  const parsed = typeof value === 'string' ? parseId<'ReplyTemplate'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

export async function listReplyTemplates(
  deps: ReviewsDependencies,
  context: CallContext,
): Promise<Result<readonly ReplyTemplateView[], ReviewsFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return denied;
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<readonly ReplyTemplateView[], ReviewsFailure>(
    context.market,
    async () => ok((await deps.templates.list(context.market, sellerId)).map(view)),
    { readOnly: true },
  );
}

/** Checks the name and text of a saved text against the Market's reply rules. */
async function checkedInput(
  deps: ReviewsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<{ name: string; body: string }, ReviewsFailure>> {
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.sellerReply) return err({ code: 'reviews.disabled' } as const);
  const content = validateReplyTemplateInput(input, { bodyMaxLength: settings.replyMaxLength });
  if (!content.ok) return err({ code: 'validation.failed', fields: content.error });
  // Same as a reply: every check runs, whatever the Market switched off for buyers' reviews.
  const rules = { ...settings.textRules, checks: undefined };
  const fields = [
    ...(checkText({ title: null, body: content.value.body }, rules).length > 0
      ? [{ path: 'body', code: 'not-allowed' }]
      : []),
    ...(checkText({ title: null, body: content.value.name }, rules).length > 0
      ? [{ path: 'name', code: 'not-allowed' }]
      : []),
  ];
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok(content.value);
}

export async function createReplyTemplate(
  deps: ReviewsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<ReplyTemplateView, ReviewsFailure>> {
  const sellerId = writingSeller(context);
  if (sellerId === null) return denied;
  const content = await checkedInput(deps, context, input);
  if (!content.ok) return content;
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReplyTemplateView, ReviewsFailure>(context.market, async () => {
    // A soft limit: the count and the insert share one unit, so parallel requests of one shop can
    // overshoot by the number in flight.
    if ((await deps.templates.count(context.market, sellerId)) >= REPLY_TEMPLATE_MAX_PER_SELLER) {
      return err({ code: 'reviews.template-limit' } as const);
    }
    const record: ReplyTemplateRecord = {
      id: deps.ids.next<'ReplyTemplate'>(),
      sellerId,
      name: content.value.name,
      body: content.value.body,
      createdAt: now,
      updatedAt: now,
    };
    await deps.templates.insert(context.market, record);
    return ok(view(record));
  });
}

export async function editReplyTemplate(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly templateId?: unknown; readonly name?: unknown; readonly body?: unknown },
): Promise<Result<ReplyTemplateView, ReviewsFailure>> {
  const sellerId = writingSeller(context);
  if (sellerId === null) return denied;
  const templateId = parseTemplateId(input?.templateId);
  if (templateId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'templateId', code: 'format' }] });
  }
  const content = await checkedInput(deps, context, input);
  if (!content.ok) return content;
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReplyTemplateView, ReviewsFailure>(context.market, async () => {
    const saved = await deps.templates.update(context.market, sellerId, templateId, {
      ...content.value,
      updatedAt: now,
    });
    return saved === null ? err({ code: 'reviews.not-found' } as const) : ok(view(saved));
  });
}

export async function deleteReplyTemplate(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly templateId?: unknown },
): Promise<Result<{ readonly deleted: true }, ReviewsFailure>> {
  const sellerId = writingSeller(context);
  if (sellerId === null) return denied;
  const templateId = parseTemplateId(input?.templateId);
  if (templateId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'templateId', code: 'format' }] });
  }
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<{ readonly deleted: true }, ReviewsFailure>(
    context.market,
    async () =>
      (await deps.templates.remove(context.market, sellerId, templateId))
        ? ok({ deleted: true } as const)
        : err({ code: 'reviews.not-found' } as const),
  );
}
