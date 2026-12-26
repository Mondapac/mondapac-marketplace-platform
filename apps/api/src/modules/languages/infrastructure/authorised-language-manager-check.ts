import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AccessDeclaration, AuthorisationCheck } from '../../../platform/authz';
import type { LanguageManagerCheck } from '../application/ports/translator-access';

/**
 * {@link LanguageManagerCheck} through identity's {@link AuthorisationCheck}, as the gate asks it: the
 * request is the admin's own, so its session is already proved. (`LiveAdminCheck` is for an anonymous
 * request that rides on an admin's session and answers false for a signed-in one.) A failure is false.
 */
export class AuthorisedLanguageManagerCheck implements LanguageManagerCheck {
  constructor(
    private readonly authorisation: AuthorisationCheck,
    /** A use case that needs `languages.language.manage` and nothing else. */
    private readonly rule: AccessDeclaration,
  ) {}

  async managesLanguages(context: CallContext, accountId: Id<'Account'>): Promise<boolean> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.accountId !== accountId) return false;
    try {
      return (await this.authorisation.check(context, this.rule)).allowed;
    } catch {
      return false;
    }
  }
}
