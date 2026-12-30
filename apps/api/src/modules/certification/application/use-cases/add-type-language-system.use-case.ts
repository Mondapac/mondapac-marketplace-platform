import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TypeLanguageAddedAudit } from '../../domain/audit';
import type { CertificationTypeCode } from '../../domain/claim-types';
import { CertificationTypeRevised } from '../../domain/events';
import { isLiveTypeStatus } from '../../domain/registry';
import {
  validateTypeRevision,
  type TypeRevisionContent,
  type TypeRevisionProblem,
} from '../../domain/type-revision';
import type { StoredType } from '../ports/registry.repository';
import type { TypeLanguageWords, TypeLanguageWordsSource } from '../ports/type-language-words';
import { registryFailure, type RegistryDependencies } from '../registry/registry.shared';
import { SEED_AUTHOR_ACCOUNT_ID } from './seed-certification-types.use-case';

export interface AddTypeLanguageInput {
  readonly language: string;
}

/** The type codes of the Market by what happened to them; the claim check covers the language only when
 * `waiting` and `withoutWords` are empty. */
export interface AddTypeLanguageOutput {
  readonly added: readonly string[];
  /** Had claim terms in the language already: never rewritten. */
  readonly unchanged: readonly string[];
  /** Has a change that waits for a second admin; run again after the decision. */
  readonly waiting: readonly string[];
  /** The checked-in file has no words for the type (a type that an admin made). */
  readonly withoutWords: readonly string[];
}

export type AddTypeLanguageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  /** There is no file of the language, or the Market has not added it (Settings, Languages). */
  | { readonly code: 'type.language-unknown' }
  | { readonly code: 'conflict.stale' }
  | {
      readonly code: 'type.revision-invalid';
      readonly typeCode: string;
      readonly issues: readonly TypeRevisionProblem[];
    };

export interface AddTypeLanguageDependencies extends Pick<
  RegistryDependencies,
  | 'unitOfWork'
  | 'registry'
  | 'audit'
  | 'outbox'
  | 'clock'
  | 'ids'
  | 'supportedLocales'
  | 'writableLocales'
  | 'badgeArtworkKeys'
> {
  readonly words: TypeLanguageWordsSource;
}

type Done = 'added' | 'unchanged' | 'waiting';

/**
 * Writes the checked-in words of a language (name, description, claim terms) on every live type of the
 * Market, active or inactive (ADR-0068 decision 5; rule `system`). A text can be checked for claims in a
 * language only when every type has terms in it, so this comes before any name in the language is loaded.
 *
 * It only adds: each type that has no claim terms in the language gets a new published revision with
 * them, and everything else on the type, also a name that a person wrote in the language, stays. More claim
 * terms never relax the check, so no second admin is asked; a type whose change waits for one is left alone
 * and answered as `waiting`. One unit per type; a second run changes nothing.
 */
export class AddTypeLanguageSystem extends UseCase<
  AddTypeLanguageInput,
  AddTypeLanguageOutput,
  AddTypeLanguageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.add-type-language-system',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('AddTypeLanguageSystem');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddTypeLanguageDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AddTypeLanguageInput,
  ): Promise<Result<AddTypeLanguageOutput, AddTypeLanguageFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, registry } = this.deps;
    const words = this.deps.words.words(input.language);
    // Else the next save of an admin would be refused for a language that the Market does not have.
    const writable = (this.deps.writableLocales ?? this.deps.supportedLocales)(market);
    if (words === null || !writable.includes(input.language)) {
      return err({ code: 'type.language-unknown' });
    }
    const listed = await unitOfWork
      .run<readonly StoredType[], never>(
        market,
        async () =>
          ok((await registry.listTypes(market, { includeClosed: false })).map((r) => r.type)),
        { readOnly: true },
      )
      .catch((error: unknown) =>
        registryFailure(context, 'certification.add-type-language.read', error),
      );
    if (!listed.ok) return listed;
    const out = {
      added: [] as string[],
      unchanged: [] as string[],
      waiting: [] as string[],
      withoutWords: [] as string[],
    };
    for (const type of listed.value) {
      if (!isLiveTypeStatus(type.status)) continue;
      const own = words.get(type.code as CertificationTypeCode);
      const done = await this.addTo(context, type, input.language, own ?? null);
      if (!done.ok) return done;
      out[done.value].push(type.code);
    }
    this.#logger.log({
      msg: 'certification.type-language.added',
      language: input.language,
      ...out,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(out);
  }

  private addTo(
    context: CallContext,
    type: StoredType,
    language: string,
    words: TypeLanguageWords | null,
  ): Promise<Result<Done | 'withoutWords', AddTypeLanguageFailure>> {
    const { deps } = this;
    const { market } = context;
    return deps.unitOfWork
      .run<Done | 'withoutWords', AddTypeLanguageFailure>(market, async () => {
        // Locked first: no admin's save of the type runs beside this one.
        await deps.registry.lockType(market, type.id, type.version);
        const published = await deps.registry.revision(market, type.publishedRevisionId);
        if (published === null) throw new Error('certification type without its revision');
        const { locales } = published.content;
        const before = Object.hasOwn(locales, language) ? locales[language]! : null;
        if (before !== null && before.claimTerms.length > 0) return ok('unchanged');
        if (words === null) return ok('withoutWords');
        for (const subject of ['type-revision', 'type-reactivation'] as const) {
          if ((await deps.registry.pendingProposal(market, subject, type.id)) !== null) {
            return ok('waiting');
          }
        }
        const text = {
          name: words.name,
          customerDescription: words.customerDescription,
          ...before,
          claimTerms: words.claimTerms,
        };
        const content = { ...published.content, locales: { ...locales, [language]: text } };
        const issues = this.issuesOf(context, content, language, published.content);
        if (issues.length > 0) {
          return err({ code: 'type.revision-invalid', typeCode: type.code, issues });
        }
        const now = deps.clock.now();
        const revisionId = deps.ids.next<'CertificationTypeRevision'>();
        await deps.registry.addRevision(market, {
          id: revisionId,
          typeId: type.id,
          content,
          authorAccountId: SEED_AUTHOR_ACCOUNT_ID as Id<'Account'>,
          changeReasonCiphertext: null,
          createdAt: now,
        });
        await deps.registry.publishRevision(market, type.id, revisionId, type.version);
        await deps.audit.record(
          context,
          TypeLanguageAddedAudit.entry(type.id, {
            before: { revisionId: type.publishedRevisionId },
            after: { revisionId },
          }),
        );
        await deps.outbox.append(context, [
          CertificationTypeRevised.record({
            aggregateId: type.id,
            aggregateVersion: type.version + 1,
            occurredAt: now,
            payload: { typeId: type.id, revisionId, claimTermsChanged: true },
          }),
        ]);
        return ok('added');
      })
      .catch((error: unknown) =>
        registryFailure(context, 'certification.add-type-language.write', error),
      );
  }

  /** The rules of a revision, and of the new language's own texts. Requirement texts may lack the language. */
  private issuesOf(
    context: CallContext,
    content: TypeRevisionContent,
    language: string,
    previous: TypeRevisionContent,
  ): readonly TypeRevisionProblem[] {
    const required = this.deps.supportedLocales(context.market).slice(0, 1);
    const allowed = Object.keys(content.locales);
    const keys = this.deps.badgeArtworkKeys;
    const whole = validateTypeRevision(content, required, previous, keys, allowed);
    if (!whole.ok) return whole.error;
    const texts = validateTypeRevision(
      { ...content, requirements: [] },
      [...required, language],
      previous,
      keys,
      allowed,
    );
    return texts.ok ? [] : texts.error;
  }
}
