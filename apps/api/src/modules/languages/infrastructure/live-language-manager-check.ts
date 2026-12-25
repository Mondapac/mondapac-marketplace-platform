import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AccessDeclaration, LiveAdminCheck } from '../../../platform/authz';
import type { LanguageManagerCheck } from '../application/ports/translator-access';

/** {@link LanguageManagerCheck} through the platform's {@link LiveAdminCheck}; a failure is false. */
export class LiveLanguageManagerCheck implements LanguageManagerCheck {
  constructor(
    private readonly live: LiveAdminCheck,
    /** A use case that needs `languages.language.manage` and nothing else. */
    private readonly rule: AccessDeclaration,
  ) {}

  async managesLanguages(context: CallContext, accountId: Id<'Account'>): Promise<boolean> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.accountId !== accountId) return false;
    return this.live.holds(context, { accountId, sessionId: actor.sessionId }, this.rule);
  }
}
