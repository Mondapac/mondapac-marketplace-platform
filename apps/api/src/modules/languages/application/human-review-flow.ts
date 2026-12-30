import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { TranslationHumanReviewed } from '../domain/audit';
import type { SupportedLanguageCode } from '../domain/supported-languages';
import { allowsKind, allowsLanguage } from '../domain/translator-scope';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { TranslationsDependencies } from './translations-dependencies';
import {
  languageOf,
  wantedTexts,
  type ApproveTranslationInput,
  type TranslationsFailure,
} from './translations-flow';

// "Mark as reviewed" (ADR-0068 decision 5; owner decision of 30 Dec 2026): a person looked at a text with
// the flag "Needs human review" and its words are right. The flag goes, the text and its status stay.

const logger = new Logger('HumanReviewFlow');

export type MarkHumanReviewedInput = Pick<ApproveTranslationInput, 'language' | 'keys'>;

export interface HumanReviewedView {
  readonly marked: number;
  /** Left as they are: changed since the person read them, or without the flag by now. */
  readonly skipped: number;
}

/** `languages.mark-human-reviewed`: the texts of one or more rows of the list, at the versions that were read. */
export async function markHumanReviewed(
  deps: TranslationsDependencies,
  context: CallContext,
  input: MarkHumanReviewedInput,
): Promise<Result<HumanReviewedView, TranslationsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const target = languageOf(deps, context, input, fields);
  const wanted = wantedTexts({ keys: input?.keys ?? null }, fields);
  if (fields.length > 0 || target === null || wanted === null) {
    return err({ code: 'validation.failed', fields });
  }
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, target.language)) return err({ code: 'access.denied' });
  const { market } = context;

  const result = await deps.unitOfWork.run<HumanReviewedView, TranslationsFailure>(
    market,
    async () => {
      const names = wanted.map(({ key }) => key);
      const keys = new Map(
        (await deps.translations.catalogueKeys(market, names)).map((key) => [key.key, key]),
      );
      const rows = new Map(
        (await deps.translations.findMany(market, target.language, names)).map((row) => [
          row.key,
          row,
        ]),
      );
      let marked = 0;
      for (const { key: name, expectedVersion } of wanted) {
        const key = keys.get(name);
        const row = rows.get(name);
        // A key outside the account's surfaces is as unknown to it as one that does not exist.
        if (key === undefined || !allowsKind(access, key.kind) || row === undefined) {
          return err({ code: 'translations.key-not-found' });
        }
        if (!(await deps.translations.markHumanReviewed(market, row.id, expectedVersion))) continue;
        marked += 1;
        await deps.audit.record(
          context,
          TranslationHumanReviewed.entry(row.id, {
            after: {
              language: target.language as SupportedLanguageCode,
              version: expectedVersion,
            },
          }),
        );
      }
      return ok({ marked, skipped: wanted.length - marked });
    },
  );
  logger.log({
    msg: 'languages.mark-human-reviewed',
    outcome: result.ok ? 'done' : result.error.code,
    language: target.language,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}
