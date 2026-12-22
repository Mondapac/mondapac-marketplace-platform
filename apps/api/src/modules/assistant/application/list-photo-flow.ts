import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  DEFAULT_ASSISTANT_SETTINGS,
  inRollout,
  type AssistantSettings,
} from '../domain/assistant-settings';
import { LIST_PHOTO_MAX_BYTES, type ListItem } from '../domain/list-photo';
import { itemsOfAnswer, listPhotoRequest, type ListPhotoReadFailure } from './list-photo-reader';
import type { AssistantDependencies } from './assistant-dependencies';
import type { ChatCaller } from './conversation-flow';
import type { ListPhotoRefusal } from './ports/list-photo';

// Reading a buyer's photo of a shopping list (buyer assistant stage 3, S3-B2; ADR-0062). Step 1 of
// two: the model copies the list's lines, the server cleans them, and the buyer sees "This is how
// I read your list" and may correct it. Nothing is planned, added or stored here: no conversation
// is touched, and the photo, the answer and the lines are not stored or logged (the log has codes
// and counts only). Step 2 is the buyer sending the checked list as an ordinary message, which is
// kept under the conversation's retention and planned like a typed list.

export interface ReadListPhotoInput {
  /** The base64 of a JPEG, PNG or WebP photo of at most 2 MiB (the widget shrinks it first). */
  readonly data: unknown;
  /** The widget's random visitor key, for a percentage rollout. */
  readonly visitor: unknown;
  /** The internal preview token the browser sent, if any (untrusted; verified by the port). */
  readonly preview?: unknown;
}

export interface ReadListPhotoResult {
  /** The lines as read, in the order written; `low` confidence lines are shown as "not sure". */
  readonly items: readonly ListItem[];
  /** The photo held more lines than a list may have; the rest were left out. */
  readonly truncated: boolean;
}

export type ReadListPhotoFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** Off, not configured, or this visitor is not in the rollout. */
  | { readonly code: 'assistant.off' }
  /** The Market allows signed-in customers only. */
  | { readonly code: 'assistant.sign-in-required' }
  /** "Read photo of a list" (or "Basket proposals from a list") is off, or the limit is 0. */
  | { readonly code: 'assistant.photo-off' }
  | { readonly code: 'assistant.paused' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'assistant.unavailable' }
  /** The photo itself was refused before any model call (type, size, pixels, unreadable). */
  | { readonly code: 'assistant.photo-file'; readonly fileCode: ListPhotoRefusal }
  | ListPhotoReadFailure;

const logger = new Logger('AssistantListPhoto');

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** 2 MiB of photo as base64 text, with the padding. */
const MAX_BASE64_LENGTH = Math.ceil(LIST_PHOTO_MAX_BYTES / 3) * 4;
const VISITOR_KEY = /^[A-Za-z0-9_-]{16,64}$/;
/** The longest a reading may take; the gateway cuts it at the capability's timeout as well. */
const READ_TIMEOUT_MS = 30_000;

const invalid = (path: string, code: string): ReadListPhotoFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/**
 * The photo counters of plan section 8's subjects: per account, or per origin and guest token.
 * null when a guest has no client origin to count: refused, never one shared bucket.
 */
function photoSubjects(
  context: CallContext,
  caller: ChatCaller,
  guestHash: string | null,
): string[] | null {
  const market = context.market.marketId;
  if (caller.kind === 'customer') return [`account:${market}:${caller.accountId}`];
  if (caller.origin === null) return null;
  const subjects = [`origin:${market}:${caller.origin}`];
  if (guestHash !== null) subjects.push(`guest:${market}:${guestHash}`);
  return subjects;
}

/**
 * Reads one photo. Checked first, in this order: the body, the Market's switch and rollout, the
 * user group, "Basket proposals from a list" and "Read photo of a list", the photo limit of the
 * hour, the chat's and the reader's gateway status (kill switch, route, caps). The photo's own
 * checks come before any model call.
 */
export async function readListPhoto(
  deps: AssistantDependencies,
  context: CallContext,
  caller: ChatCaller,
  input: ReadListPhotoInput,
): Promise<Result<ReadListPhotoResult, ReadListPhotoFailure>> {
  if (typeof input !== 'object' || input === null) return err(invalid('body', 'type'));
  if (typeof input.data !== 'string' || input.data.length === 0) {
    return err(invalid('data', 'required'));
  }
  if (input.data.length > MAX_BASE64_LENGTH) {
    return err({ code: 'assistant.photo-file', fileCode: 'file.too-large' });
  }
  if (input.data.length % 4 !== 0 || !BASE64.test(input.data)) {
    return err(invalid('data', 'format'));
  }
  const visitorKey =
    typeof input.visitor === 'string' && VISITOR_KEY.test(input.visitor) ? input.visitor : null;
  const preview =
    input.preview !== undefined &&
    deps.previewTokens.verify(context.market, input.preview, deps.clock.now());
  const { market } = context;

  const read = await deps.unitOfWork.run<AssistantSettings, never>(
    market,
    async () => ok((await deps.settings.latest(market))?.settings ?? DEFAULT_ASSISTANT_SETTINGS),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'assistant.unavailable' });
  const settings = read.value;
  if (!settings.enabled || !inRollout(settings, market.marketId, visitorKey, preview)) {
    return err({ code: 'assistant.off' });
  }
  if (caller.kind === 'guest' && settings.users === 'customers-only') {
    return err({ code: 'assistant.sign-in-required' });
  }
  const limit = caller.kind === 'customer' ? settings.customerPhotoLimit : settings.guestPhotoLimit;
  if (!settings.basketProposals || !settings.listPhotos || limit === 0) {
    return err({ code: 'assistant.photo-off' });
  }

  // A guest without a usable cookie is counted by origin alone; no token is issued here (no
  // conversation is started by a photo).
  const guestHash =
    caller.kind === 'guest' && caller.token !== null ? deps.guestTokens.hashOf(caller.token) : null;
  const subjects = photoSubjects(context, caller, guestHash);
  if (subjects === null) return err({ code: 'assistant.unavailable' });
  let retryAfterSeconds = 0;
  try {
    for (const subject of subjects) {
      const counted = await deps.limits.countPhoto(subject);
      if (counted.count > limit) {
        retryAfterSeconds = Math.max(retryAfterSeconds, counted.retryAfterSeconds);
      }
    }
  } catch {
    return err({ code: 'assistant.unavailable' });
  }
  if (retryAfterSeconds > 0) return err({ code: 'request.throttled', retryAfterSeconds });

  // Outside any unit: the gateway reads its settings and budget in units of its own. The chat's
  // own status first (a paused chat pauses the photo too), then the reader's.
  const chat = await deps.runtime.availability(context);
  if (chat === 'over-budget') return err({ code: 'assistant.paused' });
  if (chat !== 'on') return err({ code: 'assistant.off' });
  const reader = await deps.listPhotoRuntime.availability(context);
  if (reader === 'over-budget') return err({ code: 'assistant.paused' });
  if (reader !== 'on') return err({ code: 'assistant.photo-off' });

  // The photo's own checks, from its bytes, before anything is sent anywhere; then only its
  // pixels, written again as a JPEG, go on.
  const prepared = await deps.listPhotoPreparer.prepare(Buffer.from(input.data, 'base64'));
  if (!prepared.ok) return err({ code: 'assistant.photo-file', fileCode: prepared.error });

  const answer = await deps.listPhotoRuntime.read(
    context,
    listPhotoRequest(prepared.value.toString('base64')),
    READ_TIMEOUT_MS,
  );
  if (!answer.ok) {
    logger.warn({
      msg: 'assistant.list-photo.model-failed',
      failure: answer.failure,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'assistant.unavailable' });
  }
  const items = itemsOfAnswer(answer.turn);
  if (!items.ok) return items;
  return ok(items.value);
}

const listPhotoLogger = new Logger('ReadListPhoto');

/** Logs a list photo outcome: the code and the line count only, never the photo or its lines. */
export function loggedListPhoto(
  name: string,
  context: CallContext,
  result: Awaited<ReturnType<typeof readListPhoto>>,
) {
  listPhotoLogger.log({
    msg: name,
    code: result.ok ? 'read' : result.error.code,
    ...(result.ok ? { items: result.value.items.length } : {}),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}
