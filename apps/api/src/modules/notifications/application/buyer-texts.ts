import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { NotificationsPolicy } from './ports/notifications-policy';

/** What a buyer mail needs to be written in the buyer's own language (language module phase 9). */
export interface BuyerTextDependencies {
  readonly identity: IdentityFacade;
  readonly languages: LanguagesFacade;
  readonly policy: NotificationsPolicy;
}

/**
 * The Reviewed texts of the language the customer kept on the profile, read at send time, or
 * `undefined` when the mail goes out in English: no language chosen, the Market's default language,
 * a language that is not Published, an address book that cannot be read. Never an error: a text
 * that is missing or unreadable only ever means the English of the code (ADR-0057 decision 6), and
 * a lost mail is worse than an English one. Seller and admin mails never ask (English only).
 */
export async function buyerTexts(
  deps: BuyerTextDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Readonly<Record<string, string>> | undefined> {
  try {
    const chosen = await deps.identity.customerLanguageOf(context, accountId);
    if (!chosen.ok || chosen.value === null) return undefined;
    if (chosen.value === deps.policy.defaultLocale(context.market)) return undefined;
    const catalogue = await deps.languages.translationCatalogue(context, chosen.value);
    return catalogue === null ? undefined : catalogue.messages;
  } catch {
    return undefined;
  }
}
