import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { MAX_CHANGE_SET_ROWS } from '../domain/change-set';
import { PASTED_ROWS_MAX } from '../domain/price-list';
import { inspectSellerFile, SELLER_FILE_MAX_BYTES } from '../domain/seller-file';
import { sellerReadFileRequest, tableOfAnswer, type ReadFileFailure } from './seller-file-reader';
import type { AssistantDependencies } from './assistant-dependencies';
import { currentSellerSettings, featuresOf, isActingAs, sellerCallerOf } from './seller-caller';

// Reading a picture or PDF of a price list into a table (seller assistant phase 4, design flow 1
// "photo and PDF"). Step 1 of two: the model copies the file's table, the server cleans it, and the
// seller sees and may correct it. Nothing is matched, suggested or saved here, and the file and the
// table are not stored. Step 2 is the seller sending the checked table as pasted text to the
// price list reader, with all its limits, matching and confirmation. So a misread price never
// reaches a suggestion without the seller having seen it.

export interface ReadPriceFileInput {
  /** The base64 of a picture (PNG, JPEG, WebP) or a PDF of at most 5 MiB. */
  readonly data: unknown;
}

export interface ReadPriceFileResult {
  /** The header as read; the first row of the table when the file had none (`hasHeader` false). */
  readonly header: readonly string[];
  readonly hasHeader: boolean;
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
  readonly mediaType: string;
  readonly pages: number;
  /** The most rows a following read of the table takes. */
  readonly maxRows: number;
}

export type ReadPriceFileFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'assistant.off' }
  | { readonly code: 'assistant.not-in-plan' }
  | { readonly code: 'assistant.feature-off' }
  | { readonly code: 'assistant.paused' }
  | { readonly code: 'assistant.unavailable' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'price-list.file'; readonly fileCode: string }
  | ReadFileFailure;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** 5 MiB of file as base64 text, with the padding. */
const MAX_BASE64_LENGTH = Math.ceil(SELLER_FILE_MAX_BYTES / 3) * 4;
/** The longest a reading may take; the gateway cuts it as well. */
const READ_TIMEOUT_MS = 60_000;

const invalid = (path: string, code: string): ReadPriceFileFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/**
 * Reads a file. Checked first: a seller user's session, no Login-as-Seller (R3), the Market's switch,
 * the seller's plan with the `price-list` and `photo-pdf` features, the file allowance, the gateway's
 * switches and the seller's daily spend. The file's own checks come before any model call.
 */
export async function readPriceFile(
  deps: AssistantDependencies,
  context: CallContext,
  input: ReadPriceFileInput,
): Promise<Result<ReadPriceFileResult, ReadPriceFileFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  if (typeof input !== 'object' || input === null) return err(invalid('body', 'type'));
  if (typeof input.data !== 'string' || input.data.length === 0) {
    return err(invalid('data', 'required'));
  }
  if (input.data.length > MAX_BASE64_LENGTH) {
    return err({ code: 'price-list.file', fileCode: 'file.too-large' });
  }
  if (input.data.length % 4 !== 0 || !BASE64.test(input.data)) {
    return err(invalid('data', 'format'));
  }
  const { market } = context;
  const settingsRead = await deps.unitOfWork.run(
    market,
    async () => ok((await currentSellerSettings(deps, market)).settings),
    { readOnly: true },
  );
  if (!settingsRead.ok) return err({ code: 'assistant.unavailable' });
  const settings = settingsRead.value;
  if (!settings.enabled) return err({ code: 'assistant.off' });
  // Outside any unit: the entitlement is another module's facade.
  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return err({ code: 'assistant.not-in-plan' });
  const features = featuresOf(settings, grant);
  if (!features.includes('price-list') || !features.includes('photo-pdf')) {
    return err({ code: 'assistant.feature-off' });
  }
  const maxRows = Math.min(
    settings.maxRowsPerFile,
    grant.rowsPerFile,
    MAX_CHANGE_SET_ROWS,
    PASTED_ROWS_MAX,
  );

  // The file allowance: the Market's files per hour, on the shared 10-minute counter (a sixth).
  try {
    const counted = await deps.limits.count(`price-list-file:${caller.sellerId}`);
    const allowed = Math.max(1, Math.ceil(settings.sellerFilesPerHour / 6));
    if (counted.count > allowed) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
  } catch {
    return err({ code: 'assistant.unavailable' });
  }

  // The file's own checks, from its bytes, before anything is sent anywhere.
  const bytes = Buffer.from(input.data, 'base64');
  const inspected = inspectSellerFile(bytes);
  if (!inspected.ok) return err({ code: 'price-list.file', fileCode: inspected.error });

  const availability = await deps.sellerFileRuntime.availability(context, caller.sellerId);
  if (availability === 'over-budget') return err({ code: 'assistant.paused' });
  if (availability !== 'on') return err({ code: 'assistant.off' });
  const today = deps.calendar.dayOf(market, deps.clock.now());
  const spent = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.sellerUsage.spendOn(market, caller.sellerId, today)),
    { readOnly: true },
  );
  if (!spent.ok) return err({ code: 'assistant.unavailable' });
  if (spent.value >= grant.dailySpendCapMicroUsd) return err({ code: 'assistant.paused' });

  const answer = await deps.sellerFileRuntime.read(
    context,
    caller.sellerId,
    sellerReadFileRequest(input.data, inspected.value),
    READ_TIMEOUT_MS,
  );
  // What the gateway settled, against the seller's daily cap, whatever the answer was.
  if (answer.costMicroUsd > 0) {
    const counted = await deps.unitOfWork.run(market, async () => {
      await deps.sellerUsage.addSpend(market, caller.sellerId, today, answer.costMicroUsd);
      return ok(null);
    });
    if (!counted.ok) return err({ code: 'assistant.unavailable' });
  }
  if (!answer.ok) return err({ code: 'assistant.unavailable' });
  const table = tableOfAnswer(answer.turn, maxRows);
  if (!table.ok) return table;
  return ok({
    header: table.value.header,
    hasHeader: table.value.hasHeader,
    rows: table.value.rows,
    mediaType: inspected.value.mediaType,
    pages: inspected.value.pages,
    maxRows,
  });
}
