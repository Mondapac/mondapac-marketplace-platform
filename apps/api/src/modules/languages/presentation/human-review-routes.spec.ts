import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { AdminLanguagesController } from './languages.controller';
import { AdminTranslationsController } from './translations.controller';

// The HTTP side of ADR-0068 decision 5: "Mark as reviewed", and a publish without a native review.

const context = { market: { marketId: 'AU' }, correlationId: 'c' } as unknown as CallContext;
const json = { is: () => 'application/json' } as unknown as Request;
const response = { setHeader: () => undefined } as unknown as Response;

/** The controller with one fake use case at its place; the others are not called. */
function withUseCase<C>(
  type: abstract new (...args: never[]) => C,
  at: number,
  answer: unknown,
): { controller: C; inputs: unknown[] } {
  const inputs: unknown[] = [];
  const execute = (_context: CallContext, input: unknown) => {
    inputs.push(input);
    return Promise.resolve(answer);
  };
  const args = Array.from({ length: at + 1 }, () => ({ execute }));
  return { controller: Reflect.construct(type, args) as C, inputs };
}

describe('the routes of the flag "Needs human review"', () => {
  const body = { language: 'fa', keys: [{ key: 'header.search', expectedVersion: 2 }] };

  it('marks texts as reviewed and answers the counts', async () => {
    const { controller, inputs } = withUseCase(
      AdminTranslationsController,
      5,
      ok({ marked: 1, skipped: 0 }),
    );
    expect(await controller.markHumanReviewed(context, json, response, body)).toEqual({
      marked: 1,
      skipped: 0,
    });
    expect(inputs).toEqual([body]);
    await expect(
      controller.markHumanReviewed(context, json, response, { ...body, all: true }),
    ).rejects.toMatchObject({ status: 400 });
    expect(inputs).toHaveLength(1);
  });

  it('maps its refusals', async () => {
    for (const [code, status] of [
      ['access.denied', 403],
      ['translations.key-not-found', 404],
    ] as const) {
      const { controller } = withUseCase(AdminTranslationsController, 5, err({ code }));
      await expect(
        controller.markHumanReviewed(context, json, response, body),
      ).rejects.toMatchObject({ status, response: { code } });
    }
  });

  it('hands the choice to publish without a native review on, and says when it is missing', async () => {
    const missing = err({ code: 'languages.native-review-missing' });
    const { controller, inputs } = withUseCase(AdminLanguagesController, 3, missing);
    for (const sent of [
      { expectedVersion: 1 },
      { expectedVersion: 1, withoutNativeReview: true },
    ]) {
      await expect(
        controller.publishLanguage(context, 'fa', json, response, sent),
      ).rejects.toMatchObject({ status: 409, response: { code: missing.error.code } });
    }
    expect(inputs).toEqual([
      { language: 'fa', expectedVersion: 1, withoutNativeReview: undefined },
      { language: 'fa', expectedVersion: 1, withoutNativeReview: true },
    ]);
    await expect(
      controller.publishLanguage(context, 'fa', json, response, {
        expectedVersion: 1,
        force: true,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
